const crypto = require('crypto');

jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({
    buyerKycRequired: false,
    buyerKycThresholdAmount: null,
    defaultCurrency: 'IDR',
    paymentSimulationMode: 'WALLET'
  })
}));

const prisma = require('../src/config/prisma');
const { assignFixtureRoles } = require('./support/fixture-roles');
const { IDEMPOTENCY_OPERATIONS } = require('../src/constants/idempotency');
const { PAYMENT_TARGET_TYPES } = require('../src/constants/payments');
const ROLES = require('../src/constants/roles');
const { cleanupExpiredRecords } = require('../src/modules/idempotency/idempotency-cleanup.service');
const paymentService = require('../src/modules/payments/payment.service');
const idempotency = require('../src/modules/idempotency/idempotency.service');
const walletService = require('../src/modules/wallets/wallet.service');

const fixture = {
  buyerId: crypto.randomUUID(),
  vendorId: crypto.randomUUID(),
  assetId: crypto.randomUUID(),
  availabilityIds: [crypto.randomUUID(), crypto.randomUUID()],
  rentalOrderIds: [crypto.randomUUID(), crypto.randomUUID()]
};

const buyerAuth = {
  userId: fixture.buyerId,
  roles: [ROLES.BUYER]
};

const buyer = {
  id: fixture.buyerId,
  roles: [ROLES.BUYER],
  verificationStatus: 'VERIFIED'
};

async function cleanupFixture() {
  await prisma.$transaction([
    prisma.auditLog.deleteMany({
      where: {
        actorId: {
          in: [fixture.buyerId, fixture.vendorId]
        }
      }
    }),
    prisma.idempotencyRecord.deleteMany({
      where: {
        userId: {
          in: [fixture.buyerId, fixture.vendorId]
        }
      }
    }),
    prisma.notification.deleteMany({
      where: {
        userId: {
          in: [fixture.buyerId, fixture.vendorId]
        }
      }
    }),
    prisma.walletTransaction.deleteMany({
      where: {
        userId: fixture.buyerId
      }
    }),
    prisma.orderTimelineEvent.deleteMany({
      where: {
        rentalOrderId: {
          in: fixture.rentalOrderIds
        }
      }
    }),
    prisma.payment.deleteMany({
      where: {
        rentalOrderId: {
          in: fixture.rentalOrderIds
        }
      }
    })
  ]);

  await prisma.rentalOrder.deleteMany({
    where: {
      id: {
        in: fixture.rentalOrderIds
      }
    }
  });
  await prisma.assetAvailability.deleteMany({
    where: {
      id: {
        in: fixture.availabilityIds
      }
    }
  });
  await prisma.asset.deleteMany({
    where: {
      id: fixture.assetId
    }
  });
  await prisma.wallet.deleteMany({
    where: {
      userId: fixture.buyerId
    }
  });
  await prisma.user.deleteMany({
    where: {
      id: {
        in: [fixture.buyerId, fixture.vendorId]
      }
    }
  });
}

describe('PostgreSQL idempotency and payment concurrency', () => {
  beforeAll(async () => {
    const startAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const endAt = new Date(startAt.getTime() + 2 * 60 * 60 * 1000);

    await prisma.user.createMany({
      data: [
        {
          id: fixture.buyerId,
          name: 'Integration Buyer',
          email: `integration-buyer-${fixture.buyerId}@example.test`,
          passwordHash: 'integration-test-only',
          verificationStatus: 'VERIFIED',
          status: 'ACTIVE'
        },
        {
          id: fixture.vendorId,
          name: 'Integration Seller',
          email: `integration-seller-${fixture.vendorId}@example.test`,
          passwordHash: 'integration-test-only',
          verificationStatus: 'VERIFIED',
          status: 'ACTIVE'
        }
      ]
    });
    await assignFixtureRoles(prisma, [
      [fixture.buyerId, 'BUYER'],
      [fixture.vendorId, 'VENDOR']
    ]);

    await prisma.asset.create({
      data: {
        id: fixture.assetId,
        ownerId: fixture.vendorId,
        name: 'Integration Rental Asset',
        assetType: 'OTHER',
        status: 'ACTIVE',
        baseLocation: 'Integration Test'
      }
    });

    await prisma.assetAvailability.createMany({
      data: fixture.availabilityIds.map((id, index) => ({
        id,
        assetId: fixture.assetId,
        status: 'RESERVED',
        startAt: new Date(startAt.getTime() + index * 3 * 60 * 60 * 1000),
        endAt: new Date(endAt.getTime() + index * 3 * 60 * 60 * 1000),
        priceAmount: index === 0 ? 25000 : 15000,
        currency: 'IDR'
      }))
    });

    await prisma.rentalOrder.createMany({
      data: [
        {
          id: fixture.rentalOrderIds[0],
          buyerId: fixture.buyerId,
          vendorId: fixture.vendorId,
          assetId: fixture.assetId,
          availabilityId: fixture.availabilityIds[0],
          bookingStartAt: startAt,
          bookingEndAt: endAt,
          unitPriceAmount: 25000,
          durationUnit: 'booking',
          billableUnits: 1,
          priceAmount: 25000,
          currency: 'IDR',
          status: 'PENDING_PAYMENT',
          specificationSnapshot: {
            version: 1,
            capturedAt: new Date().toISOString(),
            listing: null,
            request: null,
            availability: null
          }
        },
        {
          id: fixture.rentalOrderIds[1],
          buyerId: fixture.buyerId,
          vendorId: fixture.vendorId,
          assetId: fixture.assetId,
          availabilityId: fixture.availabilityIds[1],
          bookingStartAt: new Date(startAt.getTime() + 3 * 60 * 60 * 1000),
          bookingEndAt: new Date(endAt.getTime() + 3 * 60 * 60 * 1000),
          unitPriceAmount: 15000,
          durationUnit: 'booking',
          billableUnits: 1,
          priceAmount: 15000,
          currency: 'IDR',
          status: 'PENDING_PAYMENT',
          specificationSnapshot: {
            version: 1,
            capturedAt: new Date().toISOString(),
            listing: null,
            request: null,
            availability: null
          }
        }
      ]
    });
  });

  afterAll(async () => {
    await cleanupFixture();
    await prisma.$disconnect();
  });

  it('applies two concurrent top-up retries with the same key exactly once', async () => {
    const key = crypto.randomUUID();
    const payload = {
      amount: 100000,
      currency: 'IDR',
      description: 'Concurrent integration top up'
    };

    const results = await Promise.all([
      walletService.topUp(buyerAuth, payload, key),
      walletService.topUp(buyerAuth, payload, key)
    ]);

    const wallet = await prisma.wallet.findUnique({
      where: {
        userId: fixture.buyerId
      }
    });
    const transactionCount = await prisma.walletTransaction.count({
      where: {
        userId: fixture.buyerId,
        type: 'TOP_UP'
      }
    });

    expect(results.filter((result) => result.replayed)).toHaveLength(1);
    expect(results.filter((result) => !result.replayed)).toHaveLength(1);
    expect(results[0].data.id).toBe(results[1].data.id);
    expect(Number(wallet.balance)).toBe(100000);
    expect(transactionCount).toBe(1);
    expect(
      await prisma.idempotencyRecord.count({
        where: {
          userId: fixture.buyerId,
          operation: IDEMPOTENCY_OPERATIONS.WALLET_TOP_UP,
          key
        }
      })
    ).toBe(1);
  });

  it('can retry a released unfinished cleanup claim but never deletes a completed replay', async () => {
    const options = {
      userId: fixture.buyerId,
      operation: IDEMPOTENCY_OPERATIONS.STORAGE_CLEANUP,
      key: crypto.randomUUID(),
      payload: { namespace: 'LISTINGS', minimumAgeHours: 48, batchSize: 10 }
    };
    const first = await idempotency.claim(options);
    await expect(idempotency.claim(options)).rejects.toMatchObject({ statusCode: 409 });
    expect((await idempotency.releaseClaim(first.recordId)).count).toBe(1);
    const retry = await idempotency.claim(options);
    expect(retry.recordId).not.toBe(first.recordId);
    await idempotency.complete(retry.recordId, { id: 'finished-run', status: 'SUCCEEDED' });
    expect((await idempotency.releaseClaim(retry.recordId)).count).toBe(0);
    expect(await idempotency.claim(options)).toMatchObject({ replayed: true, data: { id: 'finished-run' } });
  });

  it('charges a concurrent payment retry with the same key exactly once', async () => {
    const key = crypto.randomUUID();
    const payload = {
      targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      targetId: fixture.rentalOrderIds[0]
    };

    const results = await Promise.all([
      paymentService.create(buyerAuth, buyer, payload, key),
      paymentService.create(buyerAuth, buyer, payload, key)
    ]);

    const wallet = await prisma.wallet.findUnique({
      where: {
        userId: fixture.buyerId
      }
    });

    expect(results.filter((result) => result.replayed)).toHaveLength(1);
    expect(results.filter((result) => !result.replayed)).toHaveLength(1);
    expect(results[0].data.id).toBe(results[1].data.id);
    expect(Number(wallet.balance)).toBe(75000);
    expect(
      await prisma.payment.count({
        where: {
          rentalOrderId: fixture.rentalOrderIds[0]
        }
      })
    ).toBe(1);
    expect(
      await prisma.walletTransaction.count({
        where: {
          userId: fixture.buyerId,
          referenceId: fixture.rentalOrderIds[0],
          type: 'PAYMENT'
        }
      })
    ).toBe(1);
  });

  it('allows only one payment when different keys race for the same target', async () => {
    const payload = {
      targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      targetId: fixture.rentalOrderIds[1]
    };

    const results = await Promise.allSettled([
      paymentService.create(buyerAuth, buyer, payload, crypto.randomUUID()),
      paymentService.create(buyerAuth, buyer, payload, crypto.randomUUID())
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    const wallet = await prisma.wallet.findUnique({
      where: {
        userId: fixture.buyerId
      }
    });

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({
      statusCode: 409
    });
    expect(['Payment already exists for this target', 'Payment target is no longer pending']).toContain(
      rejected[0].reason.message
    );
    expect(Number(wallet.balance)).toBe(60000);
    expect(
      await prisma.payment.count({
        where: {
          rentalOrderId: fixture.rentalOrderIds[1]
        }
      })
    ).toBe(1);
    expect(
      await prisma.walletTransaction.count({
        where: {
          userId: fixture.buyerId,
          referenceId: fixture.rentalOrderIds[1],
          type: 'PAYMENT'
        }
      })
    ).toBe(1);
  });

  it('deletes only records older than the configured retention window', async () => {
    const staleKey = `stale-${crypto.randomUUID()}`;
    await prisma.idempotencyRecord.create({
      data: {
        userId: fixture.buyerId,
        operation: IDEMPOTENCY_OPERATIONS.PAYMENT_MARK_AS_PAID,
        key: staleKey,
        requestHash: '0'.repeat(64),
        responseBody: {
          stale: true
        },
        createdAt: new Date('2000-01-01T00:00:00.000Z')
      }
    });

    const result = await cleanupExpiredRecords({
      now: new Date('2000-01-03T00:00:00.000Z'),
      retentionHours: 24,
      batchSize: 100
    });

    expect(result.deleted).toBeGreaterThanOrEqual(1);
    expect(
      await prisma.idempotencyRecord.findFirst({
        where: {
          userId: fixture.buyerId,
          key: staleKey
        }
      })
    ).toBeNull();
    expect(
      await prisma.idempotencyRecord.count({
        where: {
          userId: fixture.buyerId,
          operation: IDEMPOTENCY_OPERATIONS.WALLET_TOP_UP
        }
      })
    ).toBe(1);
  });
});
