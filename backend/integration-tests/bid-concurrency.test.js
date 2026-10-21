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
const { assignFixtureRoles } = require('./support/fixture-roles');
const { AUCTION_STATUSES, AUCTION_TYPES } = require('../src/constants/auctions');
const { BID_STATUSES } = require('../src/constants/bids');
const { NOTIFICATION_TYPES } = require('../src/constants/notifications');
const ROLES = require('../src/constants/roles');
const { SERVICE_REQUEST_STATUSES } = require('../src/constants/service-requests');
const bidService = require('../src/modules/bids/bid.service');
const auctionService = require('../src/modules/auctions/auction.service');
const serviceRequestService = require('../src/modules/service-requests/service-request.service');
const { AUCTION_CONTENTION_MESSAGE } = require('../src/utils/transaction-lock');
const { waitForBlockedTableQuery } = require('./support/postgres-lock');

const fixture = {
  buyerId: crypto.randomUUID(),
  sellerIds: [crypto.randomUUID(), crypto.randomUUID()],
  assetIds: [crypto.randomUUID(), crypto.randomUUID()],
  categoryId: crypto.randomUUID(),
  serviceRequestId: crypto.randomUUID(),
  auctionId: crypto.randomUUID()
};

function sellerAuth(sellerId) {
  return {
    userId: sellerId,
    roles: [ROLES.VENDOR]
  };
}

function buyerAuth() {
  return {
    userId: fixture.buyerId,
    roles: [ROLES.BUYER]
  };
}

function buyerUser() {
  return {
    id: fixture.buyerId,
    roles: [ROLES.BUYER],
    verificationStatus: 'VERIFIED'
  };
}

function sellerUser(sellerId) {
  return {
    id: sellerId,
    roles: [ROLES.VENDOR],
    verificationStatus: 'VERIFIED'
  };
}

async function cleanupFixture() {
  const userIds = [fixture.buyerId, ...fixture.sellerIds];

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
  await prisma.serviceRequest.deleteMany({
    where: {
      id: fixture.serviceRequestId
    }
  });
  await prisma.asset.deleteMany({ where: { id: { in: fixture.assetIds } } });
  await prisma.category.deleteMany({ where: { id: fixture.categoryId } });
  await prisma.user.deleteMany({
    where: {
      id: {
        in: userIds
      }
    }
  });
}

async function seedFixture() {
  const now = Date.now();

  await prisma.user.createMany({
    data: [
      {
        id: fixture.buyerId,
        name: 'Concurrent Bid Buyer',
        email: `concurrent-bid-buyer-${fixture.buyerId}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      },
      ...fixture.sellerIds.map((sellerId, index) => ({
        id: sellerId,
        name: `Concurrent Bid Seller ${index + 1}`,
        email: `concurrent-bid-seller-${sellerId}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      }))
    ]
  });
  await assignFixtureRoles(prisma, [
    [fixture.buyerId, 'BUYER'],
    ...fixture.sellerIds.map((id) => [id, 'VENDOR'])
  ]);
  await prisma.category.create({
    data: {
      id: fixture.categoryId,
      slug: fixture.categoryId,
      name: 'Concurrent bid category',
      durationUnit: 'hour',
      status: 'ACTIVE'
    }
  });
  await prisma.asset.createMany({
    data: fixture.assetIds.map((id, index) => ({
      id,
      ownerId: fixture.sellerIds[index],
      categoryId: fixture.categoryId,
      name: 'Concurrent bid resource',
      assetType: 'OTHER',
      status: 'INVENTORY',
      baseLocation: 'Jakarta',
      metadata: { rentalPricing: { unitPriceAmount: 100000, currency: 'IDR' } }
    }))
  });

  await prisma.serviceRequest.create({
    data: {
      id: fixture.serviceRequestId,
      buyerId: fixture.buyerId,
      categoryId: fixture.categoryId,
      requestType: 'OTHER',
      title: 'Concurrent reverse auction request',
      startAt: new Date(now + 24 * 60 * 60 * 1000),
      endAt: new Date(now + 26 * 60 * 60 * 1000),
      maxBudget: 500000,
      currency: 'IDR',
      status: 'ON_AUCTION',
      openedAt: new Date(now - 10 * 60 * 1000)
    }
  });

  await prisma.auction.create({
    data: {
      id: fixture.auctionId,
      creatorId: fixture.buyerId,
      serviceRequestId: fixture.serviceRequestId,
      title: 'Concurrent reverse auction',
      auctionType: AUCTION_TYPES.REVERSE,
      status: AUCTION_STATUSES.OPEN,
      startAt: new Date(now - 10 * 60 * 1000),
      endAt: new Date(now + 60 * 60 * 1000),
      startingPrice: 500000,
      bidStepAmount: 10000,
      currency: 'IDR',
      publishedAt: new Date(now - 10 * 60 * 1000)
    }
  });
}

async function resetToDraftReverseAuction() {
  await prisma.auction.update({
    where: {
      id: fixture.auctionId
    },
    data: {
      status: AUCTION_STATUSES.DRAFT,
      publishedAt: null
    }
  });
  await prisma.serviceRequest.update({
    where: {
      id: fixture.serviceRequestId
    },
    data: {
      status: SERVICE_REQUEST_STATUSES.OPEN,
      cancelledAt: null,
      closedAt: null
    }
  });
}

async function raceWhileServiceRequestRowIsLocked(operations) {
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
      FROM "service_requests"
      WHERE "id" = CAST(${fixture.serviceRequestId} AS uuid)
      FOR UPDATE
    `;
    markLockAcquired();
    await sourceRowRelease;
  });

  await lockAcquired;
  const operationResults = Promise.allSettled(operations.map((operation) => operation()));

  try {
    await waitForBlockedTableQuery(prisma, 'service_requests', 2000, operations.length);
  } finally {
    releaseSourceRow();
    await sourceLock;
  }

  return operationResults;
}

describe('PostgreSQL bid concurrency', () => {
  beforeEach(async () => {
    await cleanupFixture();
    await seedFixture();
  });

  afterEach(async () => {
    await cleanupFixture();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('accepts equal reverse proposals concurrently without silently choosing a winner', async () => {
    const results = await Promise.allSettled(
      fixture.sellerIds.map((sellerId, index) =>
        bidService.create(sellerAuth(sellerId), sellerUser(sellerId), {
          auctionId: fixture.auctionId,
          assetId: fixture.assetIds[index],
          amount: 480000,
          currency: 'IDR'
        })
      )
    );
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    const bids = await prisma.bid.findMany({
      where: {
        auctionId: fixture.auctionId
      }
    });
    const notifications = await prisma.notification.findMany({
      where: {
        userId: {
          in: [fixture.buyerId, ...fixture.sellerIds]
        },
        type: NOTIFICATION_TYPES.BID_SUBMITTED
      },
      include: {
        outboxEvent: true
      }
    });

    expect(fulfilled).toHaveLength(2);
    expect(rejected).toHaveLength(0);
    expect(bids).toHaveLength(2);
    expect(bids[0]).toMatchObject({
      auctionId: fixture.auctionId,
      status: BID_STATUSES.ACTIVE
    });
    expect(Number(bids[0].amount)).toBe(480000);
    expect(notifications).toHaveLength(4);
    expect(notifications.every((notification) => notification.outboxEvent)).toBe(true);
  });

  it('keeps publish and service request edit consistent when both use the same stale version', async () => {
    await resetToDraftReverseAuction();

    const results = await raceWhileServiceRequestRowIsLocked([
      () => auctionService.publish(fixture.auctionId, buyerAuth(), buyerUser()),
      () =>
        serviceRequestService.update(fixture.serviceRequestId, buyerAuth(), buyerUser(), {
          title: 'Edited concurrently with reverse publish'
        })
    ]);
    const auction = await prisma.auction.findUnique({
      where: {
        id: fixture.auctionId
      }
    });
    const serviceRequest = await prisma.serviceRequest.findUnique({
      where: {
        id: fixture.serviceRequestId
      }
    });

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason).toMatchObject({
      statusCode: 409
    });

    if (results[0].status === 'fulfilled') {
      expect(auction.status).toBe(AUCTION_STATUSES.OPEN);
      expect(serviceRequest.status).toBe(SERVICE_REQUEST_STATUSES.ON_AUCTION);
      expect(serviceRequest.title).toBe('Concurrent reverse auction request');
    } else {
      expect(auction.status).toBe(AUCTION_STATUSES.DRAFT);
      expect(serviceRequest.status).toBe(SERVICE_REQUEST_STATUSES.OPEN);
      expect(serviceRequest.title).toBe('Edited concurrently with reverse publish');
    }
  });

  it('keeps reverse publish and service request cancellation mutually exclusive', async () => {
    await resetToDraftReverseAuction();

    const results = await raceWhileServiceRequestRowIsLocked([
      () => auctionService.publish(fixture.auctionId, buyerAuth(), buyerUser()),
      () => serviceRequestService.cancel(fixture.serviceRequestId, buyerAuth())
    ]);
    const auction = await prisma.auction.findUnique({
      where: {
        id: fixture.auctionId
      }
    });
    const serviceRequest = await prisma.serviceRequest.findUnique({
      where: {
        id: fixture.serviceRequestId
      }
    });

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason).toMatchObject({
      statusCode: 409
    });

    if (results[0].status === 'fulfilled') {
      expect(auction.status).toBe(AUCTION_STATUSES.OPEN);
      expect(serviceRequest.status).toBe(SERVICE_REQUEST_STATUSES.ON_AUCTION);
    } else {
      expect(auction.status).toBe(AUCTION_STATUSES.DRAFT);
      expect(serviceRequest.status).toBe(SERVICE_REQUEST_STATUSES.CANCELLED);
    }
  });

  it('leaves no active bids when bid submission races with auction cancellation', async () => {
    const [bidResult, cancelResult] = await Promise.allSettled([
      bidService.create(sellerAuth(fixture.sellerIds[0]), sellerUser(fixture.sellerIds[0]), {
        auctionId: fixture.auctionId,
        assetId: fixture.assetIds[0],
        amount: 480000,
        currency: 'IDR'
      }),
      auctionService.cancel(fixture.auctionId, buyerAuth())
    ]);
    const auction = await prisma.auction.findUnique({
      where: {
        id: fixture.auctionId
      }
    });
    const serviceRequest = await prisma.serviceRequest.findUnique({
      where: {
        id: fixture.serviceRequestId
      }
    });
    const bids = await prisma.bid.findMany({
      where: {
        auctionId: fixture.auctionId
      }
    });

    expect(cancelResult.status).toBe('fulfilled');
    expect(['fulfilled', 'rejected']).toContain(bidResult.status);
    expect(auction.status).toBe(AUCTION_STATUSES.CANCELLED);
    expect(serviceRequest.status).toBe('OPEN');
    expect(bids.some((bid) => bid.status === BID_STATUSES.ACTIVE)).toBe(false);
    expect(bids.every((bid) => bid.status === BID_STATUSES.REJECTED)).toBe(true);
  });

  it('does not reopen a service request changed while auction cancellation waits', async () => {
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
        FROM "service_requests"
        WHERE "id" = CAST(${fixture.serviceRequestId} AS uuid)
        FOR UPDATE
      `;
      markLockAcquired();
      await sourceRowRelease;
      await tx.serviceRequest.update({
        where: {
          id: fixture.serviceRequestId
        },
        data: {
          status: SERVICE_REQUEST_STATUSES.CANCELLED,
          cancelledAt: new Date()
        }
      });
    });

    await lockAcquired;
    const cancellation = auctionService.cancel(fixture.auctionId, buyerAuth());

    try {
      await waitForBlockedTableQuery(prisma, 'service_requests');
    } finally {
      releaseSourceRow();
    }

    await sourceMutation;
    const cancelledAuction = await cancellation;
    const serviceRequest = await prisma.serviceRequest.findUnique({
      where: {
        id: fixture.serviceRequestId
      }
    });

    expect(cancelledAuction.status).toBe(AUCTION_STATUSES.CANCELLED);
    expect(serviceRequest.status).toBe(SERVICE_REQUEST_STATUSES.CANCELLED);
  });

  it('leaves no active bids when a new bid races with winner selection', async () => {
    const selectedBidId = crypto.randomUUID();

    await prisma.bid.create({
      data: {
        id: selectedBidId,
        auctionId: fixture.auctionId,
        bidderId: fixture.sellerIds[0],
        assetId: fixture.assetIds[0],
        amount: 480000,
        currency: 'IDR',
        status: BID_STATUSES.ACTIVE
      }
    });

    const [bidResult, winnerResult] = await Promise.allSettled([
      bidService.create(sellerAuth(fixture.sellerIds[1]), sellerUser(fixture.sellerIds[1]), {
        auctionId: fixture.auctionId,
        assetId: fixture.assetIds[1],
        amount: 470000,
        currency: 'IDR'
      }),
      auctionService.selectWinner(fixture.auctionId, buyerAuth(), selectedBidId)
    ]);
    const auction = await prisma.auction.findUnique({
      where: {
        id: fixture.auctionId
      }
    });
    const order = await prisma.order.findUnique({
      where: {
        auctionId: fixture.auctionId
      }
    });
    const bids = await prisma.bid.findMany({
      where: {
        auctionId: fixture.auctionId
      }
    });

    expect(winnerResult.status).toBe('fulfilled');
    expect(['fulfilled', 'rejected']).toContain(bidResult.status);
    expect(auction.status).toBe(AUCTION_STATUSES.CLOSED);
    expect(order.winningBidId).toBe(selectedBidId);
    expect(bids.find((bid) => bid.id === selectedBidId)?.status).toBe(BID_STATUSES.WINNING);
    expect(bids.some((bid) => bid.status === BID_STATUSES.ACTIVE)).toBe(false);
  });

  it('returns a retryable conflict when the auction row remains locked past the configured timeout', async () => {
    let markLockAcquired;
    let releaseLock;
    const lockAcquired = new Promise((resolve) => {
      markLockAcquired = resolve;
    });
    const lockRelease = new Promise((resolve) => {
      releaseLock = resolve;
    });
    const blockingTransaction = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
            SELECT "id"
            FROM "auctions"
            WHERE "id" = CAST(${fixture.auctionId} AS uuid)
            FOR UPDATE
          `;
        markLockAcquired();
        await lockRelease;
      },
      {
        timeout: 15000
      }
    );

    await lockAcquired;

    try {
      await expect(
        bidService.create(sellerAuth(fixture.sellerIds[0]), sellerUser(fixture.sellerIds[0]), {
          auctionId: fixture.auctionId,
          assetId: fixture.assetIds[0],
          amount: 480000,
          currency: 'IDR'
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        message: AUCTION_CONTENTION_MESSAGE
      });
    } finally {
      releaseLock();
      await blockingTransaction;
    }

    expect(
      await prisma.bid.count({
        where: {
          auctionId: fixture.auctionId
        }
      })
    ).toBe(0);
  }, 20000);
});
