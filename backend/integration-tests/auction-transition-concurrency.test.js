const crypto = require('crypto');

jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({
    sellerKybRequired: true,
    buyerKycRequired: false,
    buyerKycThresholdAmount: null,
    defaultCurrency: 'IDR'
  })
}));

const prisma = require('../src/config/prisma');
const { ASSET_STATUSES, AVAILABILITY_STATUSES } = require('../src/constants/assets');
const { AUCTION_STATUSES, AUCTION_TYPES } = require('../src/constants/auctions');
const { BID_STATUSES } = require('../src/constants/bids');
const { NOTIFICATION_TYPES } = require('../src/constants/notifications');
const ROLES = require('../src/constants/roles');
const auctionService = require('../src/modules/auctions/auction.service');
const availabilityService = require('../src/modules/availabilities/availability.service');
const notificationService = require('../src/modules/notifications/notification.service');
const { waitForBlockedTableQuery } = require('./support/postgres-lock');

const fixture = {
  sellerId: crypto.randomUUID(),
  buyerId: crypto.randomUUID(),
  adminId: crypto.randomUUID(),
  assetId: crypto.randomUUID(),
  availabilityId: crypto.randomUUID(),
  auctionId: crypto.randomUUID(),
  bidId: crypto.randomUUID()
};

const sellerAuth = {
  userId: fixture.sellerId,
  roles: [ROLES.VENDOR]
};

const adminAuth = {
  userId: fixture.adminId,
  roles: [ROLES.ADMIN]
};

const sellerUser = {
  id: fixture.sellerId,
  roles: [ROLES.VENDOR],
  verificationStatus: 'VERIFIED'
};

async function cleanupFixture() {
  const userIds = [fixture.sellerId, fixture.buyerId, fixture.adminId];

  await prisma.notification.deleteMany({
    where: {
      userId: {
        in: userIds
      }
    }
  });
  await prisma.orderTimelineEvent.deleteMany({
    where: {
      order: {
        auctionId: fixture.auctionId
      }
    }
  });
  await prisma.payment.deleteMany({
    where: {
      order: {
        auctionId: fixture.auctionId
      }
    }
  });
  await prisma.order.deleteMany({
    where: {
      auctionId: fixture.auctionId
    }
  });
  await prisma.bid.deleteMany({
    where: {
      auctionId: fixture.auctionId
    }
  });
  await prisma.auction.deleteMany({
    where: {
      id: fixture.auctionId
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
  await prisma.user.deleteMany({
    where: {
      id: {
        in: userIds
      }
    }
  });
}

async function seedDraftForwardAuction() {
  const now = Date.now();
  const availabilityStartAt = new Date(now + 2 * 60 * 60 * 1000);
  const availabilityEndAt = new Date(now + 6 * 60 * 60 * 1000);

  await prisma.user.createMany({
    data: [
      {
        id: fixture.sellerId,
        name: 'Concurrent Transition Seller',
        email: `auction-transition-seller-${fixture.sellerId}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      },
      {
        id: fixture.buyerId,
        name: 'Concurrent Transition Buyer',
        email: `auction-transition-buyer-${fixture.buyerId}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      },
      {
        id: fixture.adminId,
        name: 'Concurrent Transition Admin',
        email: `auction-transition-admin-${fixture.adminId}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      }
    ]
  });

  await prisma.asset.create({
    data: {
      id: fixture.assetId,
      ownerId: fixture.sellerId,
      name: 'Concurrent transition equipment',
      assetType: 'OTHER',
      status: ASSET_STATUSES.ACTIVE,
      baseLocation: 'Jakarta'
    }
  });

  await prisma.assetAvailability.create({
    data: {
      id: fixture.availabilityId,
      assetId: fixture.assetId,
      status: AVAILABILITY_STATUSES.AVAILABLE,
      startAt: availabilityStartAt,
      endAt: availabilityEndAt,
      priceAmount: 100000,
      currency: 'IDR'
    }
  });

  await prisma.auction.create({
    data: {
      id: fixture.auctionId,
      creatorId: fixture.sellerId,
      assetId: fixture.assetId,
      availabilityId: fixture.availabilityId,
      title: 'Concurrent forward auction transition',
      auctionType: AUCTION_TYPES.FORWARD,
      status: AUCTION_STATUSES.DRAFT,
      startAt: new Date(now + 3 * 60 * 60 * 1000),
      endAt: new Date(now + 5 * 60 * 60 * 1000),
      startingPrice: 100000,
      bidStepAmount: 10000,
      currency: 'IDR'
    }
  });
}

async function raceWhileAvailabilityRowIsLocked(operations) {
  let markLockAcquired;
  let releaseSourceRow;
  const lockAcquired = new Promise((resolve) => {
    markLockAcquired = resolve;
  });
  const sourceRowRelease = new Promise((resolve) => {
    releaseSourceRow = resolve;
  });
  const sourceLock = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT "id"
      FROM "asset_availabilities"
      WHERE "id" = CAST(${fixture.availabilityId} AS uuid)
      FOR UPDATE
    `;
    markLockAcquired();
    await sourceRowRelease;
  });

  await lockAcquired;
  const operationResults = Promise.allSettled(operations.map((operation) => operation()));

  try {
    await waitForBlockedTableQuery(prisma, 'asset_availabilities', 2000, operations.length);
  } finally {
    releaseSourceRow();
    await sourceLock;
  }

  return operationResults;
}

describe('PostgreSQL auction transition concurrency', () => {
  beforeEach(async () => {
    await cleanupFixture();
    await seedDraftForwardAuction();
  });

  afterEach(async () => {
    await cleanupFixture();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('publishes a draft auction only once when two requests race', async () => {
    const results = await Promise.allSettled([
      auctionService.publish(fixture.auctionId, sellerAuth, sellerUser),
      auctionService.publish(fixture.auctionId, sellerAuth, sellerUser)
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    const auction = await prisma.auction.findUnique({
      where: {
        id: fixture.auctionId
      }
    });
    const availability = await prisma.assetAvailability.findUnique({
      where: {
        id: fixture.availabilityId
      }
    });

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({
      statusCode: 409
    });
    expect(auction.status).toBe(AUCTION_STATUSES.SCHEDULED);
    expect(auction.publishedAt).toBeInstanceOf(Date);
    expect(availability.status).toBe(AVAILABILITY_STATUSES.RESERVED);
  });

  it('keeps publish and availability edit consistent when both use the same stale version', async () => {
    const results = await raceWhileAvailabilityRowIsLocked([
      () => auctionService.publish(fixture.auctionId, sellerAuth, sellerUser),
      () =>
        availabilityService.update(fixture.assetId, fixture.availabilityId, sellerAuth, sellerUser, {
          notes: 'Edited concurrently with publish'
        })
    ]);
    const auction = await prisma.auction.findUnique({
      where: {
        id: fixture.auctionId
      }
    });
    const availability = await prisma.assetAvailability.findUnique({
      where: {
        id: fixture.availabilityId
      }
    });

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason).toMatchObject({
      statusCode: 409
    });

    if (results[0].status === 'fulfilled') {
      expect(auction.status).toBe(AUCTION_STATUSES.SCHEDULED);
      expect(availability.status).toBe(AVAILABILITY_STATUSES.RESERVED);
      expect(availability.notes).toBeNull();
    } else {
      expect(auction.status).toBe(AUCTION_STATUSES.DRAFT);
      expect(availability.status).toBe(AVAILABILITY_STATUSES.AVAILABLE);
      expect(availability.notes).toBe('Edited concurrently with publish');
    }
  });

  it('keeps publish and availability cancellation mutually exclusive', async () => {
    const results = await raceWhileAvailabilityRowIsLocked([
      () => auctionService.publish(fixture.auctionId, sellerAuth, sellerUser),
      () => availabilityService.cancel(fixture.assetId, fixture.availabilityId, sellerAuth)
    ]);
    const auction = await prisma.auction.findUnique({
      where: {
        id: fixture.auctionId
      }
    });
    const availability = await prisma.assetAvailability.findUnique({
      where: {
        id: fixture.availabilityId
      }
    });

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason).toMatchObject({
      statusCode: 409
    });

    if (results[0].status === 'fulfilled') {
      expect(auction.status).toBe(AUCTION_STATUSES.SCHEDULED);
      expect(availability.status).toBe(AVAILABILITY_STATUSES.RESERVED);
    } else {
      expect(auction.status).toBe(AUCTION_STATUSES.DRAFT);
      expect(availability.status).toBe(AVAILABILITY_STATUSES.CANCELLED);
    }
  });

  it('does not overwrite an availability status changed while auction cancellation waits', async () => {
    await auctionService.publish(fixture.auctionId, sellerAuth, sellerUser);

    let markLockAcquired;
    let releaseSourceRow;
    const lockAcquired = new Promise((resolve) => {
      markLockAcquired = resolve;
    });
    const sourceRowRelease = new Promise((resolve) => {
      releaseSourceRow = resolve;
    });
    const sourceMutation = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id"
        FROM "asset_availabilities"
        WHERE "id" = CAST(${fixture.availabilityId} AS uuid)
        FOR UPDATE
      `;
      markLockAcquired();
      await sourceRowRelease;
      await tx.assetAvailability.update({
        where: {
          id: fixture.availabilityId
        },
        data: {
          status: AVAILABILITY_STATUSES.BLOCKED
        }
      });
    });

    await lockAcquired;
    const cancellation = auctionService.cancel(fixture.auctionId, sellerAuth);

    try {
      await waitForBlockedTableQuery(prisma, 'asset_availabilities');
    } finally {
      releaseSourceRow();
    }

    await sourceMutation;
    const cancelledAuction = await cancellation;
    const availability = await prisma.assetAvailability.findUnique({
      where: {
        id: fixture.availabilityId
      }
    });

    expect(cancelledAuction.status).toBe(AUCTION_STATUSES.CANCELLED);
    expect(availability.status).toBe(AVAILABILITY_STATUSES.BLOCKED);
  });

  it('closes once and creates one order with transactional notification outboxes', async () => {
    await auctionService.publish(fixture.auctionId, sellerAuth, sellerUser);
    await prisma.bid.create({
      data: {
        id: fixture.bidId,
        auctionId: fixture.auctionId,
        bidderId: fixture.buyerId,
        amount: 120000,
        currency: 'IDR',
        status: BID_STATUSES.ACTIVE
      }
    });

    const results = await Promise.allSettled([
      auctionService.close(fixture.auctionId, adminAuth),
      auctionService.close(fixture.auctionId, adminAuth)
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    const auction = await prisma.auction.findUnique({
      where: {
        id: fixture.auctionId
      }
    });
    const orders = await prisma.order.findMany({
      where: {
        auctionId: fixture.auctionId
      },
      include: {
        timeline: true
      }
    });
    const bids = await prisma.bid.findMany({
      where: {
        auctionId: fixture.auctionId
      }
    });
    const notifications = await prisma.notification.findMany({
      where: {
        OR: [
          {
            type: NOTIFICATION_TYPES.AUCTION_CLOSED,
            referenceType: 'AUCTION',
            referenceId: fixture.auctionId
          },
          {
            type: NOTIFICATION_TYPES.AUCTION_WINNER_SELECTED,
            referenceType: orders[0].orderType,
            referenceId: orders[0].id
          }
        ]
      },
      include: {
        outboxEvent: true
      }
    });

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({
      statusCode: 409,
      message: 'Auction cannot be closed from its current status'
    });
    expect(auction.status).toBe(AUCTION_STATUSES.CLOSED);
    expect(orders).toHaveLength(1);
    expect(orders[0].winningBidId).toBe(fixture.bidId);
    expect(orders[0].timeline).toHaveLength(1);
    expect(orders[0].timeline[0].actorId).toBe(fixture.adminId);
    expect(bids).toHaveLength(1);
    expect(bids[0].status).toBe(BID_STATUSES.WINNING);
    expect(notifications).toHaveLength(3);
    expect(notifications.every((notification) => notification.outboxEvent)).toBe(true);
  });

  it('rolls back the close transition when transactional notification creation fails', async () => {
    await auctionService.publish(fixture.auctionId, sellerAuth, sellerUser);
    await prisma.bid.create({
      data: {
        id: fixture.bidId,
        auctionId: fixture.auctionId,
        bidderId: fixture.buyerId,
        amount: 120000,
        currency: 'IDR',
        status: BID_STATUSES.ACTIVE
      }
    });

    const notificationFailure = jest
      .spyOn(notificationService, 'createManyForUsers')
      .mockRejectedValueOnce(new Error('simulated notification write failure'));

    try {
      await expect(auctionService.close(fixture.auctionId, adminAuth)).rejects.toThrow(
        'simulated notification write failure'
      );
    } finally {
      notificationFailure.mockRestore();
    }

    const auction = await prisma.auction.findUnique({
      where: {
        id: fixture.auctionId
      }
    });
    const bid = await prisma.bid.findUnique({
      where: {
        id: fixture.bidId
      }
    });
    const orderCount = await prisma.order.count({
      where: {
        auctionId: fixture.auctionId
      }
    });
    const notificationCount = await prisma.notification.count({
      where: {
        referenceId: fixture.auctionId
      }
    });

    expect(auction.status).toBe(AUCTION_STATUSES.SCHEDULED);
    expect(auction.closedAt).toBeNull();
    expect(bid.status).toBe(BID_STATUSES.ACTIVE);
    expect(orderCount).toBe(0);
    expect(notificationCount).toBe(0);
  });
});
