// Coalescing is covered by availability-release and real PostgreSQL regression tests.
jest.mock('../../availabilities/availability-release.service', () => ({
  releaseAvailability: jest.fn((tx, id) =>
    tx.assetAvailability.updateMany({
      where: { id, status: 'RESERVED' },
      data: { status: 'AVAILABLE' }
    })
  )
}));

jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  assetAvailability: {
    updateMany: jest.fn()
  },
  order: {
    findMany: jest.fn(),
    updateMany: jest.fn()
  }
}));

jest.mock('../../audit-logs/audit-log.service', () => ({
  createSafely: jest.fn()
}));

jest.mock('../../notifications/notification.service', () => ({
  createManyForUsers: jest.fn()
}));

jest.mock('../../order-timeline/order-timeline.service', () => ({
  recordStatusChanged: jest.fn()
}));

const prisma = require('../../../config/prisma');
const { AVAILABILITY_STATUSES } = require('../../../constants/assets');
const { ORDER_STATUSES, ORDER_TYPES } = require('../../../constants/orders');
const { PAYMENT_TARGET_TYPES } = require('../../../constants/payments');
const auditLogService = require('../../audit-logs/audit-log.service');
const notificationService = require('../../notifications/notification.service');
const orderTimelineService = require('../../order-timeline/order-timeline.service');
const { expirePendingOrders } = require('../order-expiration.service');

const orderId = '11111111-1111-4111-8111-111111111111';
const buyerId = '22222222-2222-4222-8222-222222222222';
const vendorId = '33333333-3333-4333-8333-333333333333';
const availabilityId = '44444444-4444-4444-8444-444444444444';

function createExpiredOrder(overrides = {}) {
  return {
    id: orderId,
    orderType: ORDER_TYPES.FORWARD_AUCTION,
    buyerId,
    vendorId,
    availabilityId,
    paymentExpiresAt: new Date('2026-07-20T01:00:00.000Z'),
    ...overrides
  };
}

describe('Auction-order payment expiration service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(async (handler) => handler(prisma));
    prisma.order.updateMany.mockResolvedValue({ count: 1 });
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 1 });
    notificationService.createManyForUsers.mockResolvedValue([]);
    orderTimelineService.recordStatusChanged.mockResolvedValue({});
    auditLogService.createSafely.mockResolvedValue({});
  });

  it('expires pending orders, releases availability, and records operational evidence', async () => {
    const now = new Date('2026-07-20T02:00:00.000Z');
    prisma.order.findMany.mockResolvedValue([createExpiredOrder()]);

    const result = await expirePendingOrders({ now, batchSize: 10 });

    expect(prisma.order.findMany).toHaveBeenCalledWith({
      where: {
        status: ORDER_STATUSES.PENDING_PAYMENT,
        paymentExpiresAt: {
          not: null,
          lte: now
        }
      },
      orderBy: {
        paymentExpiresAt: 'asc'
      },
      take: 10,
      select: {
        id: true,
        orderType: true,
        buyerId: true,
        vendorId: true,
        availabilityId: true,
        orderGroupId: true,
        paymentExpiresAt: true
      }
    });
    expect(prisma.order.updateMany).toHaveBeenCalledWith({
      where: {
        id: orderId,
        status: ORDER_STATUSES.PENDING_PAYMENT,
        paymentExpiresAt: {
          lte: now
        }
      },
      data: {
        status: ORDER_STATUSES.CANCELLED,
        cancelledAt: now
      }
    });
    expect(prisma.assetAvailability.updateMany).toHaveBeenCalledWith({
      where: {
        id: availabilityId,
        status: AVAILABILITY_STATUSES.RESERVED
      },
      data: {
        status: AVAILABILITY_STATUSES.AVAILABLE
      }
    });
    expect(orderTimelineService.recordStatusChanged).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        targetId: orderId,
        actorId: null,
        fromStatus: ORDER_STATUSES.PENDING_PAYMENT,
        toStatus: ORDER_STATUSES.CANCELLED,
        metadata: expect.objectContaining({
          reason: 'PAYMENT_EXPIRED',
          availabilityReleased: true
        })
      })
    );
    expect(notificationService.createManyForUsers).toHaveBeenCalledWith(
      prisma,
      expect.arrayContaining([
        expect.objectContaining({ userId: buyerId }),
        expect.objectContaining({ userId: vendorId })
      ])
    );
    expect(auditLogService.createSafely).toHaveBeenCalledWith(
      expect.objectContaining({
        actorRole: 'SYSTEM',
        action: 'AUCTION_ORDER_PAYMENT_EXPIRED',
        entityId: orderId
      }),
      prisma
    );
    expect(result).toEqual({
      scanned: 1,
      expired: 1,
      skipped: 0,
      failed: 0
    });
  });

  it('supports orders without an availability', async () => {
    prisma.order.findMany.mockResolvedValue([
      createExpiredOrder({
        orderType: ORDER_TYPES.REVERSE_AUCTION,
        availabilityId: null
      })
    ]);

    const result = await expirePendingOrders({
      now: new Date('2026-07-20T02:00:00.000Z'),
      batchSize: 10
    });

    expect(prisma.assetAvailability.updateMany).not.toHaveBeenCalled();
    expect(orderTimelineService.recordStatusChanged).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        metadata: expect.objectContaining({
          availabilityReleased: false
        })
      })
    );
    expect(result.expired).toBe(1);
  });

  it('skips an order when payment changed its status first', async () => {
    prisma.order.findMany.mockResolvedValue([createExpiredOrder()]);
    prisma.order.updateMany.mockResolvedValue({ count: 0 });

    const result = await expirePendingOrders({
      now: new Date('2026-07-20T02:00:00.000Z'),
      batchSize: 10
    });

    expect(prisma.assetAvailability.updateMany).not.toHaveBeenCalled();
    expect(result).toEqual({
      scanned: 1,
      expired: 0,
      skipped: 1,
      failed: 0
    });
  });

  it('can scope an expiration run to selected order IDs', async () => {
    prisma.order.findMany.mockResolvedValue([]);

    await expirePendingOrders({
      now: new Date('2026-07-20T02:00:00.000Z'),
      batchSize: 10,
      orderIds: [orderId, orderId]
    });

    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: {
            in: [orderId]
          }
        })
      })
    );
  });

  it('continues the batch and audits a failed expiration', async () => {
    prisma.order.findMany.mockResolvedValue([createExpiredOrder()]);
    prisma.order.updateMany.mockRejectedValue(new Error('database unavailable'));

    const result = await expirePendingOrders({
      now: new Date('2026-07-20T02:00:00.000Z'),
      batchSize: 10
    });

    expect(auditLogService.createSafely).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'AUCTION_ORDER_PAYMENT_EXPIRY_FAILED',
        entityId: orderId,
        statusCode: 500
      })
    );
    expect(result.failed).toBe(1);
  });

  it('rejects invalid scoped ID lists before querying', async () => {
    await expect(expirePendingOrders({ orderIds: [] })).rejects.toThrow(
      'orderIds must be a non-empty array of IDs when provided'
    );
    expect(prisma.order.findMany).not.toHaveBeenCalled();
  });
});
