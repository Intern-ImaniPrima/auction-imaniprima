jest.mock('../../../config/prisma', () => ({}));
jest.mock('../../audit-logs/audit-log.service', () => ({ create: jest.fn() }));
const { assignForReadiness } = require('../tracking-assignment.service');
const auth = { userId: 'seller', roles: ['VENDOR'] };
const target = { targetType: 'RENTAL_ORDER', targetId: 'order' };
const order = {
  id: 'order',
  vendorId: 'seller',
  assetId: 'asset',
  quantity: 2,
  status: 'CONFIRMED',
  bookingStartAt: new Date('2099-01-01'),
  bookingEndAt: new Date('2099-01-02'),
  specificationSnapshot: { listing: { trackingMode: 'SIMULATED' } },
  asset: {}
};
function txFor(units) {
  return {
    $queryRaw: jest.fn(),
    rentalOrder: { findUnique: jest.fn().mockResolvedValue(order) },
    trackingAssignment: { deleteMany: jest.fn(), createMany: jest.fn() },
    trackingUnit: {
      findMany: jest.fn().mockResolvedValueOnce([]).mockResolvedValue(units),
      updateMany: jest.fn(),
      update: jest.fn()
    }
  };
}
describe('atomic selection for readiness', () => {
  it('leaves legacy readiness alone when no selection was sent', async () => {
    await expect(assignForReadiness({}, auth, target, undefined, {})).resolves.toBeUndefined();
  });
  it.each([undefined, ['one'], ['one', 'one']])('rejects incomplete or repeated ids %j', async (ids) => {
    const tx = txFor([]);
    await expect(assignForReadiness(tx, auth, target, ids, order)).rejects.toMatchObject({ statusCode: 400 });
    expect(tx.trackingUnit.updateMany).not.toHaveBeenCalled();
  });
  it('rejects another Seller and a booking without tracking', async () => {
    await expect(
      assignForReadiness(txFor([]), { ...auth, userId: 'other' }, target, ['a', 'b'], order)
    ).rejects.toMatchObject({ statusCode: 404 });
    const tx = txFor([]);
    tx.rentalOrder.findUnique.mockResolvedValue({
      ...order,
      specificationSnapshot: { listing: { trackingMode: 'NONE' } }
    });
    await expect(assignForReadiness(tx, auth, target, ['a', 'b'], order)).rejects.toMatchObject({
      statusCode: 409
    });
  });
  it('does not steal a unit assigned to a future paid order', async () => {
    const tx = txFor([{ id: 'a', rentalOrder: { ...order, id: 'elsewhere' } }, { id: 'b' }]);
    await expect(assignForReadiness(tx, auth, target, ['a', 'b'], order)).rejects.toMatchObject({
      statusCode: 409
    });
    expect(tx.trackingUnit.updateMany).not.toHaveBeenCalled();
  });
  it('locks unit ids in a consistent order and assigns the complete set', async () => {
    const tx = txFor([{ id: 'a' }, { id: 'b' }]);
    await assignForReadiness(tx, auth, target, ['b', 'a'], order);
    const values = tx.$queryRaw.mock.calls.map((call) => call.slice(1));
    expect(values.slice(1)).toEqual([['a'], ['b']]);
    expect(tx.trackingAssignment.createMany).toHaveBeenCalledWith({
      data: [
        { unitId: 'a', rentalOrderId: 'order' },
        { unitId: 'b', rentalOrderId: 'order' }
      ],
      skipDuplicates: true
    });
  });
  it('is idempotent for the existing complete selection', async () => {
    const tx = txFor([]);
    tx.trackingUnit.findMany
      .mockReset()
      .mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }])
      .mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    await assignForReadiness(tx, auth, target, ['b', 'a'], order);
    expect(tx.trackingUnit.updateMany).not.toHaveBeenCalled();
  });
});
