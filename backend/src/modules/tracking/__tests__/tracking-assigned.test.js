jest.mock('../../../config/prisma', () => ({
  rentalOrder: { findUnique: jest.fn() },
  order: { findUnique: jest.fn() },
  trackingUnit: { count: jest.fn(), findMany: jest.fn() },
  $transaction: jest.fn(async (queries) => Promise.all(queries))
}));
const prisma = require('../../../config/prisma');
const { assigned } = require('../tracking-assignment.service');
const auth = { userId: 'seller', roles: ['VENDOR'] };
const target = { targetType: 'RENTAL_ORDER', targetId: 'order' };
const query = { page: 2, limit: 50 };
const order = {
  vendorId: 'seller',
  quantity: 51,
  status: 'CONFIRMED',
  bookingStartAt: new Date('2099-01-01'),
  bookingEndAt: new Date('2099-01-02'),
  specificationSnapshot: { listing: { trackingMode: 'SIMULATED' } }
};
beforeEach(() => {
  jest.clearAllMocks();
  prisma.rentalOrder.findUnique.mockResolvedValue(order);
  prisma.order.findUnique.mockResolvedValue({ ...order, orderType: 'REVERSE_AUCTION' });
  prisma.trackingUnit.count.mockResolvedValue(51);
  prisma.trackingUnit.findMany.mockResolvedValue([{ id: 'unit-51', label: 'CDD 51' }]);
});
afterEach(() => jest.useRealTimers());
it.each(['RENTAL_ORDER', 'AUCTION_ORDER'])(
  '%s closes the change window exactly at the booking start, not one millisecond later',
  async (targetType) => {
    jest.useFakeTimers();
    const start = new Date('2026-11-15T02:00:00.000Z');
    const value = { ...order, orderType: 'REVERSE_AUCTION', bookingStartAt: start };
    prisma.rentalOrder.findUnique.mockResolvedValue(value);
    prisma.order.findUnique.mockResolvedValue(value);
    const request = { ...target, targetType };
    jest.setSystemTime(start.getTime() - 1);
    expect((await assigned(auth, request, query)).canChange).toBe(true);
    jest.setSystemTime(start);
    expect((await assigned(auth, request, query)).canChange).toBe(false);
    jest.setSystemTime(start.getTime() + 1);
    expect((await assigned(auth, request, query)).canChange).toBe(false);
  }
);
it('returns the same missing-order response without querying fleet data', async () => {
  prisma.rentalOrder.findUnique.mockResolvedValue(null);
  await expect(assigned(auth, target, query)).rejects.toMatchObject({ statusCode: 404 });
  expect(prisma.trackingUnit.findMany).not.toHaveBeenCalled();
});
it('paginates only this order assignments and selects no position or other order data', async () => {
  const result = await assigned(auth, target, query);
  expect(result.items).toEqual([{ id: 'unit-51', label: 'CDD 51' }]);
  expect(result.meta).toEqual({ page: 2, limit: 50, total: 51, totalPages: 2 });
  expect(prisma.trackingUnit.findMany).toHaveBeenCalledWith({
    where: {
      OR: [
        { assignments: { some: { rentalOrderId: 'order' } } },
        { assignments: { none: {} }, rentalOrderId: 'order' }
      ]
    },
    select: { id: true, label: true },
    orderBy: [{ label: 'asc' }, { id: 'asc' }],
    skip: 50,
    take: 50
  });
});
it.each(['BUYER', 'ADMIN'])('rejects %s even when it is a transaction party', async (role) => {
  await expect(assigned({ ...auth, roles: [role] }, target, query)).rejects.toMatchObject({
    statusCode: 403
  });
  expect(prisma.trackingUnit.findMany).not.toHaveBeenCalled();
});
it('does not disclose another seller assignment', async () => {
  await expect(assigned({ ...auth, userId: 'outsider' }, target, query)).rejects.toMatchObject({
    statusCode: 404
  });
  expect(prisma.trackingUnit.findMany).not.toHaveBeenCalled();
});
it.each(['CONFIRMED', 'COMPLETED', 'CANCELLED'])(
  'keeps assignment names after the interval for %s without allowing changes',
  async (status) => {
    prisma.rentalOrder.findUnique.mockResolvedValue({
      ...order,
      status,
      bookingStartAt: new Date('2020-01-01'),
      bookingEndAt: new Date('2020-01-02')
    });
    expect(await assigned(auth, target, query)).toMatchObject({
      canChange: false,
      items: [{ id: 'unit-51', label: 'CDD 51' }]
    });
  }
);
it('does not infer tracking from current listing changes for a NONE or legacy contract', async () => {
  prisma.rentalOrder.findUnique.mockResolvedValue({
    ...order,
    specificationSnapshot: { listing: { trackingMode: 'NONE' } }
  });
  expect(await assigned(auth, target, query)).toMatchObject({
    canChange: false,
    items: [],
    meta: { total: 0 }
  });
  expect(prisma.trackingUnit.findMany).not.toHaveBeenCalled();
});
it('supports reverse orders but not a forward-auction order', async () => {
  const reverse = { targetType: 'AUCTION_ORDER', targetId: 'order' };
  expect(await assigned(auth, reverse, query)).toMatchObject({ canChange: true });
  prisma.order.findUnique.mockResolvedValue({ ...order, orderType: 'FORWARD_AUCTION' });
  await expect(assigned(auth, reverse, query)).rejects.toMatchObject({ statusCode: 409 });
});
it('keeps a unit resumed when unpausing together with updating duration', async () => {
  const trackingService = require('../tracking.service');
  const existingUnit = {
    id: 'unit-1',
    assetId: 'asset-1',
    label: 'Truck 1',
    source: 'SIMULATED',
    routeCoordinates: [
      [106.8, -6.2],
      [106.9, -6.2]
    ],
    durationSeconds: 300,
    startedAt: new Date('2026-12-01T01:00:00.000Z'),
    pausedAt: new Date('2026-12-01T01:02:00.000Z'),
    catalogVisible: true,
    retiredAt: null,
    asset: { id: 'asset-1', name: 'Truck', ownerId: auth.userId, inventoryPoolId: null },
    assignments: []
  };
  prisma.trackingUnit.findUnique = jest.fn().mockResolvedValue(existingUnit);
  prisma.trackingUnit.update = jest.fn().mockImplementation(async ({ data }) => ({
    ...existingUnit,
    ...data
  }));
  prisma.auditLog = {
    create: jest.fn().mockResolvedValue({ id: 'audit-1', createdAt: new Date(), metadata: {} })
  };
  prisma.$queryRaw = jest.fn().mockResolvedValue([]);
  prisma.$transaction = jest.fn().mockImplementation((fn) => fn(prisma));

  const updated = await trackingService.update('unit-1', auth, {
    paused: false,
    durationSeconds: 600
  });
  expect(prisma.trackingUnit.update).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ durationSeconds: 600, pausedAt: null })
    })
  );
  expect(updated.simulationState).toBe('RUNNING');
});
