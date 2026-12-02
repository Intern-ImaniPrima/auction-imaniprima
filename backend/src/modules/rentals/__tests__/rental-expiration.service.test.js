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
  rentalOrder: {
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
const { PAYMENT_TARGET_TYPES } = require('../../../constants/payments');
const { RENTAL_ORDER_STATUSES } = require('../../../constants/rentals');
const auditLogService = require('../../audit-logs/audit-log.service');
const notificationService = require('../../notifications/notification.service');
const orderTimelineService = require('../../order-timeline/order-timeline.service');
const { expirePendingRentals } = require('../rental-expiration.service');

const rentalId = '11111111-1111-4111-8111-111111111111';
const buyerId = '22222222-2222-4222-8222-222222222222';
const vendorId = '33333333-3333-4333-8333-333333333333';
const availabilityId = '44444444-4444-4444-8444-444444444444';

function createExpiredRental(overrides = {}) {
  return {
    id: rentalId,
    buyerId,
    vendorId,
    availabilityId,
    paymentExpiresAt: new Date('2026-07-20T01:00:00.000Z'),
    ...overrides
  };
}

describe('Rental payment expiration service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(async (handler) => handler(prisma));
    prisma.rentalOrder.updateMany.mockResolvedValue({ count: 1 });
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 1 });
    notificationService.createManyForUsers.mockResolvedValue([]);
    orderTimelineService.recordStatusChanged.mockResolvedValue({});
    auditLogService.createSafely.mockResolvedValue({});
  });

  it('expires pending rentals, releases availability, and records operational evidence', async () => {
    const now = new Date('2026-07-20T02:00:00.000Z');
    const rental = createExpiredRental();
    prisma.rentalOrder.findMany.mockResolvedValue([rental]);

    const result = await expirePendingRentals({ now, batchSize: 10 });

    expect(prisma.rentalOrder.findMany).toHaveBeenCalledWith({
      where: {
        status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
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
        buyerId: true,
        vendorId: true,
        availabilityId: true,
        paymentExpiresAt: true
      }
    });
    expect(prisma.rentalOrder.updateMany).toHaveBeenCalledWith({
      where: {
        id: rentalId,
        status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
        paymentExpiresAt: {
          lte: now
        }
      },
      data: {
        status: RENTAL_ORDER_STATUSES.CANCELLED,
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
        targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
        targetId: rentalId,
        actorId: null,
        fromStatus: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
        toStatus: RENTAL_ORDER_STATUSES.CANCELLED,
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
        action: 'RENTAL_PAYMENT_EXPIRED',
        entityId: rentalId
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

  it('skips a rental when payment changed its status first', async () => {
    prisma.rentalOrder.findMany.mockResolvedValue([createExpiredRental()]);
    prisma.rentalOrder.updateMany.mockResolvedValue({ count: 0 });

    const result = await expirePendingRentals({
      now: new Date('2026-07-20T02:00:00.000Z'),
      batchSize: 10
    });

    expect(prisma.assetAvailability.updateMany).not.toHaveBeenCalled();
    expect(orderTimelineService.recordStatusChanged).not.toHaveBeenCalled();
    expect(result).toEqual({
      scanned: 1,
      expired: 0,
      skipped: 1,
      failed: 0
    });
  });

  it('can scope an expiration run to selected rental IDs', async () => {
    const now = new Date('2026-07-20T02:00:00.000Z');
    prisma.rentalOrder.findMany.mockResolvedValue([]);

    await expirePendingRentals({
      now,
      batchSize: 10,
      rentalIds: [rentalId, rentalId]
    });

    expect(prisma.rentalOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: {
            in: [rentalId]
          }
        })
      })
    );
  });

  it('continues the batch and audits a failed expiration', async () => {
    prisma.rentalOrder.findMany.mockResolvedValue([createExpiredRental()]);
    prisma.rentalOrder.updateMany.mockRejectedValue(new Error('database unavailable'));

    const result = await expirePendingRentals({
      now: new Date('2026-07-20T02:00:00.000Z'),
      batchSize: 10
    });

    expect(auditLogService.createSafely).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'RENTAL_PAYMENT_EXPIRY_FAILED',
        entityId: rentalId,
        statusCode: 500
      })
    );
    expect(result).toEqual({
      scanned: 1,
      expired: 0,
      skipped: 0,
      failed: 1
    });
  });

  it('rejects invalid batch options before querying', async () => {
    await expect(expirePendingRentals({ batchSize: 0 })).rejects.toThrow(
      'batchSize must be a positive integer'
    );
    expect(prisma.rentalOrder.findMany).not.toHaveBeenCalled();
  });

  it('rejects an empty scoped ID list before querying', async () => {
    await expect(expirePendingRentals({ rentalIds: [] })).rejects.toThrow(
      'rentalIds must be a non-empty array of IDs when provided'
    );
    expect(prisma.rentalOrder.findMany).not.toHaveBeenCalled();
  });

  it('drains backlog across multiple batches while excluding already seen rental IDs', async () => {
    const secondRentalId = '88888888-8888-8888-8888-888888888888';
    const first = createExpiredRental({ id: rentalId });
    const second = createExpiredRental({ id: secondRentalId });

    prisma.rentalOrder.findMany
      .mockResolvedValueOnce([first])
      .mockResolvedValueOnce([second])
      .mockResolvedValueOnce([]);

    const result = await expirePendingRentals({
      now: new Date('2026-07-20T02:00:00.000Z'),
      batchSize: 1
    });

    expect(result).toEqual({
      scanned: 2,
      expired: 2,
      skipped: 0,
      failed: 0
    });
    expect(prisma.rentalOrder.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({
          id: { notIn: [rentalId] }
        })
      })
    );
  });
});
