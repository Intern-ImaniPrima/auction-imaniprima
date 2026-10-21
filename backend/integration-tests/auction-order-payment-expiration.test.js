const crypto = require('crypto');

jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({
    buyerKycRequired: false,
    buyerKycThresholdAmount: null,
    defaultCurrency: 'IDR',
    paymentSimulationMode: 'WALLET',
    sellerKybRequired: false
  })
}));

const prisma = require('../src/config/prisma');
const { assignFixtureRoles } = require('./support/fixture-roles');
const { PAYMENT_TARGET_TYPES } = require('../src/constants/payments');
const ROLES = require('../src/constants/roles');
const { expirePendingOrders } = require('../src/modules/orders/order-expiration.service');
const orderService = require('../src/modules/orders/order.service');
const paymentService = require('../src/modules/payments/payment.service');

const fixture = {
  sellerId: crypto.randomUUID(),
  buyerId: crypto.randomUUID(),
  assetId: crypto.randomUUID(),
  availabilityId: crypto.randomUUID(),
  orderIds: [],
  auctionIds: [],
  bidIds: []
};

const buyerAuth = {
  userId: fixture.buyerId,
  roles: [ROLES.BUYER]
};

const sellerAuth = {
  userId: fixture.sellerId,
  roles: [ROLES.VENDOR]
};

const buyer = {
  id: fixture.buyerId,
  roles: [ROLES.BUYER],
  verificationStatus: 'UNVERIFIED'
};

async function createPendingOrder({ paymentExpiresAt = new Date(Date.now() + 30 * 60 * 1000) } = {}) {
  const auctionId = crypto.randomUUID();
  const bidId = crypto.randomUUID();
  const orderId = crypto.randomUUID();
  fixture.auctionIds.push(auctionId);
  fixture.bidIds.push(bidId);
  fixture.orderIds.push(orderId);

  const availability = await prisma.assetAvailability.update({
    where: {
      id: fixture.availabilityId
    },
    data: {
      status: 'RESERVED'
    }
  });

  const auctionStartAt = new Date(Date.now() - 2 * 60 * 60 * 1000);
  const auctionEndAt = new Date(Date.now() - 60 * 60 * 1000);
  await prisma.auction.create({
    data: {
      id: auctionId,
      creatorId: fixture.sellerId,
      assetId: fixture.assetId,
      availabilityId: fixture.availabilityId,
      title: 'Auction Order Expiry Integration',
      auctionType: 'FORWARD',
      status: 'CLOSED',
      startAt: auctionStartAt,
      endAt: auctionEndAt,
      startingPrice: 100000,
      bidStepAmount: 10000,
      currency: 'IDR',
      publishedAt: auctionStartAt,
      closedAt: auctionEndAt
    }
  });
  await prisma.bid.create({
    data: {
      id: bidId,
      auctionId,
      bidderId: fixture.buyerId,
      amount: 125000,
      currency: 'IDR',
      status: 'WINNING'
    }
  });

  return prisma.order.create({
    data: {
      id: orderId,
      orderType: 'FORWARD_AUCTION',
      auctionId,
      winningBidId: bidId,
      buyerId: fixture.buyerId,
      vendorId: fixture.sellerId,
      assetId: fixture.assetId,
      availabilityId: fixture.availabilityId,
      bookingStartAt: availability.startAt,
      bookingEndAt: availability.endAt,
      unitPriceAmount: 125000,
      durationUnit: 'auction',
      billableUnits: 1,
      amount: 125000,
      currency: 'IDR',
      status: 'PENDING_PAYMENT',
      specificationSnapshot: {
        version: 1,
        capturedAt: new Date().toISOString(),
        listing: null,
        request: null,
        availability: null
      },
      paymentExpiresAt,
      timeline: {
        create: {
          targetType: 'AUCTION_ORDER',
          eventType: 'CREATED',
          fromStatus: null,
          toStatus: 'PENDING_PAYMENT',
          actorId: fixture.buyerId,
          title: 'Auction order dibuat',
          message: 'Auction order integration dibuat dan menunggu pembayaran.'
        }
      }
    }
  });
}

async function cleanupFixture() {
  const orderFilter = { in: fixture.orderIds };

  await prisma.auditLog.deleteMany({
    where: {
      OR: [
        {
          actorId: {
            in: [fixture.buyerId, fixture.sellerId]
          }
        },
        {
          entityType: 'Order',
          entityId: orderFilter
        }
      ]
    }
  });
  await prisma.idempotencyRecord.deleteMany({
    where: {
      userId: fixture.buyerId
    }
  });
  await prisma.notification.deleteMany({
    where: {
      userId: {
        in: [fixture.buyerId, fixture.sellerId]
      }
    }
  });
  await prisma.walletTransaction.deleteMany({
    where: {
      userId: fixture.buyerId
    }
  });
  await prisma.orderTimelineEvent.deleteMany({
    where: {
      orderId: orderFilter
    }
  });
  await prisma.payment.deleteMany({
    where: {
      orderId: orderFilter
    }
  });
  await prisma.order.deleteMany({
    where: {
      id: orderFilter
    }
  });
  await prisma.bid.deleteMany({
    where: {
      id: {
        in: fixture.bidIds
      }
    }
  });
  await prisma.auction.deleteMany({
    where: {
      id: {
        in: fixture.auctionIds
      }
    }
  });
  await prisma.assetAvailability.deleteMany({
    where: {
      id: fixture.availabilityId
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
        in: [fixture.buyerId, fixture.sellerId]
      }
    }
  });
}

describe('PostgreSQL auction-order payment expiration', () => {
  beforeAll(async () => {
    await cleanupFixture();

    await prisma.user.createMany({
      data: [
        {
          id: fixture.sellerId,
          name: 'Order Expiry Integration Seller',
          email: `order-expiry-seller-${fixture.sellerId}@example.test`,
          passwordHash: 'integration-test-only',
          verificationStatus: 'VERIFIED',
          status: 'ACTIVE'
        },
        {
          id: fixture.buyerId,
          name: 'Order Expiry Integration Buyer',
          email: `order-expiry-buyer-${fixture.buyerId}@example.test`,
          passwordHash: 'integration-test-only',
          verificationStatus: 'UNVERIFIED',
          status: 'ACTIVE'
        }
      ]
    });
    await assignFixtureRoles(prisma, [
      [fixture.buyerId, 'BUYER'],
      [fixture.sellerId, 'VENDOR']
    ]);
    await prisma.asset.create({
      data: {
        id: fixture.assetId,
        ownerId: fixture.sellerId,
        name: 'Auction Order Expiry Asset',
        assetType: 'OTHER',
        status: 'ACTIVE',
        baseLocation: 'Integration Test'
      }
    });

    const startAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await prisma.assetAvailability.create({
      data: {
        id: fixture.availabilityId,
        assetId: fixture.assetId,
        status: 'AVAILABLE',
        startAt,
        endAt: new Date(startAt.getTime() + 2 * 60 * 60 * 1000),
        priceAmount: 125000,
        currency: 'IDR'
      }
    });
    await prisma.wallet.create({
      data: {
        userId: fixture.buyerId,
        balance: 500000,
        currency: 'IDR'
      }
    });
  });

  beforeEach(async () => {
    await prisma.assetAvailability.update({
      where: {
        id: fixture.availabilityId
      },
      data: {
        status: 'AVAILABLE'
      }
    });
    await prisma.wallet.update({
      where: {
        userId: fixture.buyerId
      },
      data: {
        balance: 500000
      }
    });
  });

  afterAll(async () => {
    await cleanupFixture();
    await prisma.$disconnect();
  });

  it('expires an unpaid auction order and releases its availability', async () => {
    const now = new Date('2000-01-02T00:00:00.000Z');
    const order = await createPendingOrder({
      paymentExpiresAt: new Date('2000-01-01T00:00:00.000Z')
    });

    const result = await expirePendingOrders({
      now,
      batchSize: 10,
      orderIds: [order.id]
    });
    const [expiredOrder, availability, timeline, auditLog] = await Promise.all([
      prisma.order.findUnique({ where: { id: order.id } }),
      prisma.assetAvailability.findUnique({ where: { id: fixture.availabilityId } }),
      prisma.orderTimelineEvent.findFirst({
        where: {
          orderId: order.id,
          eventType: 'CANCELLED'
        }
      }),
      prisma.auditLog.findFirst({
        where: {
          action: 'AUCTION_ORDER_PAYMENT_EXPIRED',
          entityId: order.id
        }
      })
    ]);

    expect(result).toMatchObject({ expired: 1, failed: 0 });
    expect(expiredOrder.status).toBe('CANCELLED');
    expect(availability.status).toBe('AVAILABLE');
    expect(timeline.metadata).toMatchObject({
      reason: 'PAYMENT_EXPIRED',
      availabilityReleased: true
    });
    expect(auditLog).not.toBeNull();
    expect(
      await prisma.notification.count({
        where: {
          referenceId: order.id,
          title: 'Auction order kedaluwarsa'
        }
      })
    ).toBe(2);
  });

  it('rejects wallet payment after the auction-order deadline', async () => {
    const order = await createPendingOrder({
      paymentExpiresAt: new Date('2000-01-01T00:00:00.000Z')
    });

    await expect(
      paymentService.create(
        buyerAuth,
        buyer,
        {
          targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
          targetId: order.id
        },
        crypto.randomUUID()
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Payment deadline has expired'
    });

    const wallet = await prisma.wallet.findUnique({
      where: {
        userId: fixture.buyerId
      }
    });
    expect(Number(wallet.balance)).toBe(500000);

    await expirePendingOrders({
      now: new Date('2000-01-02T00:00:00.000Z'),
      batchSize: 10,
      orderIds: [order.id]
    });
  });

  it('keeps payment and expiration outcomes atomic during a race', async () => {
    const order = await createPendingOrder();
    const schedulerNow = new Date(order.paymentExpiresAt.getTime() + 1000);

    await Promise.allSettled([
      expirePendingOrders({ now: schedulerNow, batchSize: 10, orderIds: [order.id] }),
      paymentService.create(
        buyerAuth,
        buyer,
        {
          targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
          targetId: order.id
        },
        crypto.randomUUID()
      )
    ]);

    const [persistedOrder, payment, availability, wallet] = await Promise.all([
      prisma.order.findUnique({ where: { id: order.id } }),
      prisma.payment.findUnique({ where: { orderId: order.id } }),
      prisma.assetAvailability.findUnique({ where: { id: fixture.availabilityId } }),
      prisma.wallet.findUnique({ where: { userId: fixture.buyerId } })
    ]);

    if (persistedOrder.status === 'CONFIRMED') {
      expect(payment).not.toBeNull();
      expect(availability.status).toBe('RESERVED');
      expect(Number(wallet.balance)).toBe(375000);
    } else {
      expect(persistedOrder.status).toBe('CANCELLED');
      expect(payment).toBeNull();
      expect(availability.status).toBe('AVAILABLE');
      expect(Number(wallet.balance)).toBe(500000);
    }
  });

  it('keeps manual cancellation and wallet payment atomic during a race', async () => {
    const order = await createPendingOrder();

    const results = await Promise.allSettled([
      orderService.cancel(order.id, buyerAuth),
      paymentService.create(
        buyerAuth,
        buyer,
        {
          targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
          targetId: order.id
        },
        crypto.randomUUID()
      )
    ]);

    const [persistedOrder, payment, availability, wallet, terminalTimeline, notifications] =
      await Promise.all([
        prisma.order.findUnique({ where: { id: order.id } }),
        prisma.payment.findUnique({ where: { orderId: order.id } }),
        prisma.assetAvailability.findUnique({ where: { id: fixture.availabilityId } }),
        prisma.wallet.findUnique({ where: { userId: fixture.buyerId } }),
        prisma.orderTimelineEvent.findMany({
          where: {
            orderId: order.id,
            eventType: {
              in: ['CANCELLED', 'PAYMENT_SUCCEEDED']
            }
          }
        }),
        prisma.notification.findMany({
          where: {
            referenceId: order.id,
            type: {
              in: ['ORDER_CANCELLED', 'PAYMENT_SUCCEEDED']
            }
          }
        })
      ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(terminalTimeline).toHaveLength(1);
    expect(notifications).toHaveLength(2);

    if (persistedOrder.status === 'CONFIRMED') {
      expect(payment).not.toBeNull();
      expect(availability.status).toBe('RESERVED');
      expect(Number(wallet.balance)).toBe(375000);
      expect(terminalTimeline[0].eventType).toBe('PAYMENT_SUCCEEDED');
    } else {
      expect(persistedOrder.status).toBe('CANCELLED');
      expect(payment).toBeNull();
      expect(availability.status).toBe('AVAILABLE');
      expect(Number(wallet.balance)).toBe(500000);
      expect(terminalTimeline[0]).toMatchObject({
        eventType: 'CANCELLED',
        metadata: {
          reason: 'MANUAL_CANCEL',
          availabilityReleased: true
        }
      });
    }
  });

  it('creates cancellation side effects only once when manual requests race', async () => {
    const order = await createPendingOrder();

    const results = await Promise.allSettled([
      orderService.cancel(order.id, buyerAuth),
      orderService.cancel(order.id, buyerAuth)
    ]);

    const [persistedOrder, availability, timelineCount, notificationCount] = await Promise.all([
      prisma.order.findUnique({ where: { id: order.id } }),
      prisma.assetAvailability.findUnique({ where: { id: fixture.availabilityId } }),
      prisma.orderTimelineEvent.count({
        where: {
          orderId: order.id,
          eventType: 'CANCELLED'
        }
      }),
      prisma.notification.count({
        where: {
          referenceId: order.id,
          type: 'ORDER_CANCELLED'
        }
      })
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(persistedOrder.status).toBe('CANCELLED');
    expect(availability.status).toBe('AVAILABLE');
    expect(timelineCount).toBe(1);
    expect(notificationCount).toBe(2);
  });

  it('completes a confirmed auction order only once when requests race', async () => {
    const order = await createPendingOrder();
    await paymentService.create(
      buyerAuth,
      buyer,
      {
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        targetId: order.id
      },
      crypto.randomUUID()
    );
    jest.useFakeTimers({
      now: order.bookingEndAt.getTime() + 1000,
      doNotFake: ['nextTick', 'setImmediate']
    });

    let results;
    try {
      results = await Promise.allSettled([
        orderService.complete(order.id, sellerAuth, {
          completionNote: 'Layanan pengiriman selesai sesuai jadwal.'
        }),
        orderService.complete(order.id, sellerAuth, {
          completionNote: 'Layanan pengiriman selesai sesuai jadwal.'
        })
      ]);
    } finally {
      jest.useRealTimers();
    }

    const [persistedOrder, availability, wallet, timelineCount, notificationCount] = await Promise.all([
      prisma.order.findUnique({ where: { id: order.id } }),
      prisma.assetAvailability.findUnique({ where: { id: fixture.availabilityId } }),
      prisma.wallet.findUnique({ where: { userId: fixture.buyerId } }),
      prisma.orderTimelineEvent.count({
        where: {
          orderId: order.id,
          eventType: 'COMPLETED'
        }
      }),
      prisma.notification.count({
        where: {
          referenceId: order.id,
          type: 'ORDER_COMPLETED'
        }
      })
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(persistedOrder.status).toBe('COMPLETED');
    expect(availability.status).toBe('RESERVED');
    expect(Number(wallet.balance)).toBe(375000);
    expect(timelineCount).toBe(1);
    expect(notificationCount).toBe(2);
  });
});
