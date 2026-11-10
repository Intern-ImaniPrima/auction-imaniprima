const { releaseAvailability } = require('../availability-release.service');

const window = (id, start, end, overrides = {}) => ({
  id,
  assetId: 'asset',
  startAt: new Date(start),
  endAt: new Date(end),
  priceAmount: 100000,
  currency: 'IDR',
  notes: null,
  operatingHours: null,
  updatedAt: new Date('2026-01-01'),
  ...overrides
});
const anchor = window('reserved', '2099-01-01T09:00Z', '2099-01-01T12:00Z');
const left = window('left', '2099-01-01T00:00Z', '2099-01-01T09:00Z');
const right = window('right', '2099-01-01T12:00Z', '2099-01-02T00:00Z');
let tx;
beforeEach(() => {
  tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    assetAvailability: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn().mockResolvedValue(anchor),
      findMany: jest.fn().mockResolvedValue([left, anchor, right])
    }
  };
});
it('restores contiguous identical supply without deleting historical references', async () => {
  await expect(releaseAvailability(tx, anchor.id)).resolves.toEqual({ count: 1 });
  expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  expect(tx.assetAvailability.updateMany).toHaveBeenLastCalledWith({
    where: { id: anchor.id, status: 'AVAILABLE', updatedAt: anchor.updatedAt },
    data: { startAt: left.startAt, endAt: right.endAt }
  });
  expect(tx.assetAvailability.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({
        rentalOrders: { none: { status: { not: 'CANCELLED' } } },
        orders: { none: { status: { not: 'CANCELLED' } } }
      })
    })
  );
  expect(tx.assetAvailability.updateMany).toHaveBeenCalledTimes(4);
});
it.each([
  { priceAmount: 200000 },
  { currency: 'USD' },
  { notes: 'Different supply' },
  { operatingHours: { start: '09:00', end: '17:00' } },
  { startAt: new Date('2099-01-01T13:00Z') }
])('does not merge a neighbor with a different contract or a gap: %j', async (overrides) => {
  tx.assetAvailability.findMany.mockResolvedValue([anchor, { ...right, ...overrides }]);
  await releaseAvailability(tx, anchor.id);
  expect(tx.assetAvailability.updateMany).toHaveBeenCalledTimes(1);
});
it('is idempotent if another action already released the window', async () => {
  tx.assetAvailability.updateMany.mockResolvedValue({ count: 0 });
  await expect(releaseAvailability(tx, anchor.id)).resolves.toEqual({ count: 0 });
  expect(tx.assetAvailability.findMany).not.toHaveBeenCalled();
});
it('cancels a private-only hold without creating publicly available supply', async () => {
  tx.assetAvailability.findUnique.mockResolvedValue({ ...anchor, supplySnapshot: [] });
  tx.assetAvailability.create = jest.fn();
  await expect(releaseAvailability(tx, anchor.id)).resolves.toEqual({ count: 1 });
  expect(tx.assetAvailability.updateMany).toHaveBeenCalledWith({
    where: { id: anchor.id, status: 'RESERVED' },
    data: { status: 'CANCELLED' }
  });
  expect(tx.assetAvailability.create).not.toHaveBeenCalled();
  expect(tx.assetAvailability.findMany).not.toHaveBeenCalled();
});
it('restores only the originally published fragment and does not restore it twice', async () => {
  const snapshot = [
    {
      startAt: anchor.startAt.toISOString(),
      endAt: '2099-01-01T10:00:00.000Z',
      priceAmount: '100000',
      currency: 'IDR',
      notes: null,
      operatingHours: null
    }
  ];
  tx.assetAvailability.findUnique.mockResolvedValue({ ...anchor, supplySnapshot: snapshot });
  tx.assetAvailability.create = jest.fn(async ({ data }) => ({
    ...data,
    id: 'restored',
    updatedAt: anchor.updatedAt
  }));
  tx.assetAvailability.findMany.mockResolvedValue([]);
  await releaseAvailability(tx, anchor.id);
  expect(tx.assetAvailability.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      startAt: anchor.startAt,
      endAt: new Date(snapshot[0].endAt),
      status: 'AVAILABLE',
      assetId: anchor.assetId
    })
  });
  tx.assetAvailability.updateMany.mockResolvedValue({ count: 0 });
  await releaseAvailability(tx, anchor.id);
  expect(tx.assetAvailability.create).toHaveBeenCalledTimes(1);
});
it('does not merge supply with a live historical order', async () => {
  tx.assetAvailability.findMany.mockResolvedValue([left, right]);
  await releaseAvailability(tx, anchor.id);
  expect(tx.assetAvailability.updateMany).toHaveBeenCalledTimes(1);
});
it.each([2, 4])('rolls back when a neighbor or anchor changed concurrently at write %s', async (write) => {
  let count = 0;
  tx.assetAvailability.updateMany.mockImplementation(async () => ({ count: ++count === write ? 0 : 1 }));
  await expect(releaseAvailability(tx, anchor.id)).rejects.toMatchObject({ statusCode: 409 });
});
