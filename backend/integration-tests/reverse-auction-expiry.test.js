// Reverse auction auto-close (business decision 2026-11-11, mentor ratification pending):
// close without a winner only when nothing can still be awarded, never pick a winner.
const crypto = require('crypto');

const prisma = require('../src/config/prisma');
const { assignFixtureRoles } = require('./support/fixture-roles');
const { AUCTION_STATUSES, AUCTION_TYPES } = require('../src/constants/auctions');
const { BID_STATUSES } = require('../src/constants/bids');
const { NOTIFICATION_TYPES } = require('../src/constants/notifications');
const { SERVICE_REQUEST_STATUSES } = require('../src/constants/service-requests');
const auctionService = require('../src/modules/auctions/auction.service');
const { closeExpiredReverseAuctions } = require('../src/modules/auctions/auction-scheduler.service');

const HOUR = 60 * 60 * 1000;
const fixtures = [];

// requestStart / auctionEnd are offsets from now; each bid may carry its own adjusted start.
async function seed({ label, requestStart, auctionEnd, bids = [] }) {
  const now = Date.now();
  const f = {
    label,
    buyerId: crypto.randomUUID(),
    sellerIds: bids.map(() => crypto.randomUUID()),
    assetIds: bids.map(() => crypto.randomUUID()),
    categoryId: crypto.randomUUID(),
    serviceRequestId: crypto.randomUUID(),
    auctionId: crypto.randomUUID()
  };
  fixtures.push(f);
  await prisma.user.createMany({
    data: [f.buyerId, ...f.sellerIds].map((id, index) => ({
      id,
      name: `Expiry ${label} ${index}`,
      email: `reverse-expiry-${id}@example.test`,
      passwordHash: 'integration-test-only',
      verificationStatus: 'VERIFIED',
      status: 'ACTIVE'
    }))
  });
  await assignFixtureRoles(prisma, [[f.buyerId, 'BUYER'], ...f.sellerIds.map((id) => [id, 'VENDOR'])]);
  await prisma.category.create({
    data: {
      id: f.categoryId,
      slug: f.categoryId,
      name: 'Expiry category',
      durationUnit: 'hour',
      status: 'ACTIVE'
    }
  });
  if (f.assetIds.length) {
    await prisma.asset.createMany({
      data: f.assetIds.map((id, index) => ({
        id,
        ownerId: f.sellerIds[index],
        categoryId: f.categoryId,
        name: `Expiry asset ${label} ${index}`,
        assetType: 'OTHER',
        status: 'ACTIVE',
        baseLocation: 'Integration Test'
      }))
    });
  }
  await prisma.serviceRequest.create({
    data: {
      id: f.serviceRequestId,
      buyerId: f.buyerId,
      categoryId: f.categoryId,
      requestType: 'OTHER',
      title: `Expiry request ${label}`,
      startAt: new Date(now + requestStart),
      endAt: new Date(now + requestStart + 2 * HOUR),
      maxBudget: 500000,
      currency: 'IDR',
      status: SERVICE_REQUEST_STATUSES.ON_AUCTION,
      openedAt: new Date(now - 3 * HOUR)
    }
  });
  await prisma.auction.create({
    data: {
      id: f.auctionId,
      creatorId: f.buyerId,
      serviceRequestId: f.serviceRequestId,
      title: `Expiry auction ${label}`,
      auctionType: AUCTION_TYPES.REVERSE,
      status: AUCTION_STATUSES.OPEN,
      startAt: new Date(now - 3 * HOUR),
      endAt: new Date(now + auctionEnd),
      startingPrice: 500000,
      bidStepAmount: 10000,
      currency: 'IDR',
      publishedAt: new Date(now - 3 * HOUR)
    }
  });
  if (bids.length) {
    await prisma.bid.createMany({
      data: bids.map((bid, index) => ({
        auctionId: f.auctionId,
        bidderId: f.sellerIds[index],
        assetId: f.assetIds[index],
        amount: 300000 + index * 10000,
        currency: 'IDR',
        status: BID_STATUSES.ACTIVE,
        offeredStartAt: bid.offeredStart === undefined ? null : new Date(now + bid.offeredStart),
        offeredEndAt: bid.offeredStart === undefined ? null : new Date(now + bid.offeredStart + 2 * HOUR)
      }))
    });
  }
  return f;
}

const state = async (f) => ({
  auction: (await prisma.auction.findUnique({ where: { id: f.auctionId } })).status,
  request: (await prisma.serviceRequest.findUnique({ where: { id: f.serviceRequestId } })).status,
  bids: (await prisma.bid.findMany({ where: { auctionId: f.auctionId } })).map((bid) => bid.status)
});

describe('PostgreSQL reverse auction auto-close without auto-award', () => {
  afterAll(async () => {
    for (const f of fixtures) {
      const userIds = [f.buyerId, ...f.sellerIds];
      await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.auditLog.deleteMany({ where: { entityId: f.auctionId } });
      await prisma.bid.deleteMany({ where: { auctionId: f.auctionId } });
      await prisma.auction.deleteMany({ where: { id: f.auctionId } });
      await prisma.serviceRequest.deleteMany({ where: { id: f.serviceRequestId } });
      await prisma.asset.deleteMany({ where: { id: { in: f.assetIds } } });
      await prisma.category.deleteMany({ where: { id: f.categoryId } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await prisma.$disconnect();
  });

  it('closes an auction whose bidding ended without any offer', async () => {
    const f = await seed({ label: 'no-bids', requestStart: 24 * HOUR, auctionEnd: -10 * 60 * 1000 });
    expect((await auctionService.expireUnawardableReverseAuction(f.auctionId)).action).toBe('no_bids');
    await closeExpiredReverseAuctions();
    expect(await state(f)).toEqual({ auction: 'CLOSED', request: 'CLOSED', bids: [] });
    expect(
      await prisma.auditLog.count({
        where: { entityId: f.auctionId, action: 'REVERSE_AUCTION_AUTO_CLOSE_NO_BIDS' }
      })
    ).toBe(1);
  });

  it('keeps the Buyer decision open after bidding ends while an offer can still start', async () => {
    const f = await seed({
      label: 'awardable',
      requestStart: 24 * HOUR,
      auctionEnd: -10 * 60 * 1000,
      bids: [{}, {}]
    });
    await closeExpiredReverseAuctions();
    expect(await state(f)).toEqual({ auction: 'OPEN', request: 'ON_AUCTION', bids: ['ACTIVE', 'ACTIVE'] });
  });

  it('closes without a winner when every offered start has passed, and tells Buyer and Sellers', async () => {
    const f = await seed({ label: 'expired', requestStart: -HOUR, auctionEnd: -2 * HOUR, bids: [{}, {}] });
    await closeExpiredReverseAuctions();
    expect(await state(f)).toEqual({ auction: 'CLOSED', request: 'CLOSED', bids: ['REJECTED', 'REJECTED'] });
    expect(await prisma.order.count({ where: { auctionId: f.auctionId } })).toBe(0);
    const notified = await prisma.notification.findMany({
      where: { referenceId: f.auctionId, type: NOTIFICATION_TYPES.AUCTION_CLOSED }
    });
    expect(notified.map((n) => n.userId).sort()).toEqual([f.buyerId, ...f.sellerIds].sort());
    expect(
      await prisma.auditLog.count({
        where: { entityId: f.auctionId, action: 'REVERSE_AUCTION_AUTO_EXPIRE_UNAWARDED' }
      })
    ).toBe(1);
  });

  it('stays open when the request start passed but one offer proposes a later start', async () => {
    const f = await seed({
      label: 'adjusted',
      requestStart: -HOUR,
      auctionEnd: -2 * HOUR,
      bids: [{}, { offeredStart: 6 * HOUR }]
    });
    await closeExpiredReverseAuctions();
    expect(await state(f)).toEqual({ auction: 'OPEN', request: 'ON_AUCTION', bids: ['ACTIVE', 'ACTIVE'] });
  });

  it('leaves an auction alone while bidding is still running', async () => {
    const f = await seed({ label: 'running', requestStart: 24 * HOUR, auctionEnd: 2 * HOUR });
    expect((await auctionService.expireUnawardableReverseAuction(f.auctionId)).action).toBe('skipped');
    await closeExpiredReverseAuctions();
    expect((await state(f)).auction).toBe('OPEN');
  });

  it('expires later pages even while older auctions still await the Buyer decision', async () => {
    const awaiting = await seed({
      label: 'pagination-awardable',
      requestStart: 24 * HOUR,
      auctionEnd: -10 * HOUR,
      bids: [{}]
    });
    const expired = await seed({
      label: 'pagination-expired',
      requestStart: -HOUR,
      auctionEnd: -8 * HOUR,
      bids: [{}]
    });
    await closeExpiredReverseAuctions({ batchSize: 1 });
    expect((await state(awaiting)).auction).toBe('OPEN');
    expect(await state(expired)).toEqual({ auction: 'CLOSED', request: 'CLOSED', bids: ['REJECTED'] });
    expect(await prisma.order.count({ where: { auctionId: expired.auctionId } })).toBe(0);
  });
});
