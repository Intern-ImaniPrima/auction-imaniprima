const {
  createSchema,
  querySchema,
  paramsSchema,
  cancelSchema
} = require('../inventory-maintenance.validation');
const {
  capacitySegments,
  assertInventoryCapacity,
  assertStockReduction,
  inventoryCalendars
} = require('../../availabilities/inventory-capacity');

const at = (hour) => new Date(Date.UTC(2099, 0, 1, hour));
const payload = {
  clientRequestId: '11111111-1111-4111-8111-111111111111',
  startAt: at(9).toISOString(),
  endAt: at(17).toISOString(),
  quantity: 2,
  reason: 'Scheduled unit inspection'
};
const source = { startAt: at(7), endAt: at(20), status: 'AVAILABLE' };
const reduction = { assetId: 'asset', startAt: at(10), endAt: at(12), quantity: 2 };

describe('partial inventory maintenance contracts and capacity', () => {
  it('requires structured numbers and explicit retry identity rather than descriptive attributes', () => {
    expect(createSchema.parse(payload)).toMatchObject({ quantity: 2, startAt: at(9), endAt: at(17) });
    expect(querySchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(cancelSchema.parse(undefined)).toEqual({});
  });
  it.each([
    { quantity: 0 },
    { quantity: -1 },
    { quantity: 1.5 },
    { quantity: '2' },
    { quantity: 10001 },
    { quantity: null },
    { quantity: true },
    { reason: 'short' },
    { reason: 'x'.repeat(501) },
    { clientRequestId: undefined },
    { clientRequestId: 'not-uuid' },
    { ownerId: 'forged' },
    { status: 'CANCELLED' },
    { assetId: payload.clientRequestId },
    { startAt: '2099-01-01' },
    { endAt: '2099-01-01T17:00' },
    { endAt: payload.startAt },
    { endAt: '2099-01-01T08:59:59Z' }
  ])('rejects invalid maintenance inputs %j', (invalid) => {
    expect(createSchema.safeParse({ ...payload, ...invalid }).success).toBe(false);
  });
  it('rejects invalid IDs, pagination and forged cancellation fields', () => {
    expect(paramsSchema.safeParse({ id: 'bad' }).success).toBe(false);
    expect(querySchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(cancelSchema.safeParse({ quantity: 7 }).success).toBe(false);
  });
  it('separates reserved from maintained stock at half-open boundaries', () => {
    const rows = capacitySegments(source, [{ startAt: at(11), endAt: at(14), quantity: 3 }], 7, [reduction]);
    expect(rows.map((row) => [row.reservedQuantity, row.maintenanceQuantity, row.availableQuantity])).toEqual(
      [
        [0, 0, 7],
        [0, 2, 5],
        [3, 2, 2],
        [3, 0, 4],
        [0, 0, 7]
      ]
    );
    expect(rows[1].startAt).toEqual(at(10));
    expect(rows[3].startAt).toEqual(at(12));
  });
  it('preserves the no-maintenance baseline shape for existing clients', () => {
    expect(capacitySegments(source, [], 7)).toEqual([
      { startAt: at(7), endAt: at(20), reservedQuantity: 0, availableQuantity: 7 }
    ]);
  });
  it('uses simultaneous booking plus maintenance occupancy, not summed independent peaks', async () => {
    const client = {
      assetAvailability: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ status: 'RESERVED', startAt: at(12), endAt: at(14), quantity: 5 }])
      },
      inventoryMaintenance: { findMany: jest.fn().mockResolvedValue([reduction]) }
    };
    expect(await assertInventoryCapacity(client, { id: 'asset', totalQuantity: 7 }, at(9), at(17), 2)).toBe(
      2
    );
    await expect(
      assertInventoryCapacity(client, { id: 'asset', totalQuantity: 7 }, at(9), at(17), 3)
    ).rejects.toMatchObject({ statusCode: 409 });
  });
  it('rejects stock reduction below maintained plus reserved commitments', async () => {
    const client = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      assetAvailability: {
        findMany: jest.fn().mockResolvedValue([{ startAt: at(11), endAt: at(14), quantity: 5 }])
      },
      inventoryMaintenance: { findMany: jest.fn().mockResolvedValue([reduction]) },
      trackingUnit: { count: jest.fn().mockResolvedValue(0) }
    };
    await expect(assertStockReduction(client, { id: 'asset' }, 6)).rejects.toMatchObject({ statusCode: 409 });
    await expect(assertStockReduction(client, { id: 'asset' }, 7)).resolves.toBeUndefined();
  });
  it('exposes reduced segments for quantity one without returning private reasons or physical IDs', async () => {
    const client = {
      assetAvailability: { findMany: jest.fn().mockResolvedValue([]) },
      inventoryMaintenance: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ ...reduction, quantity: 1, reason: 'private', id: 'private-id' }])
      }
    };
    const [asset] = await inventoryCalendars(client, [
      { id: 'asset', totalQuantity: 1, availabilities: [source] }
    ]);
    expect(asset.availabilities[0].capacitySegments[1]).toMatchObject({
      availableQuantity: 0,
      reservedQuantity: 0,
      maintenanceQuantity: 1
    });
    expect(JSON.stringify(asset)).not.toContain('private');
  });
});
