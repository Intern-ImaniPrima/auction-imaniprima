const { randomUUID } = require('node:crypto');

jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({
    sellerKybRequired: false,
    buyerKycRequired: false,
    buyerKycThresholdAmount: null,
    defaultCurrency: 'IDR',
    paymentSimulationMode: 'WALLET'
  })
}));

const prisma = require('../src/config/prisma');
const { assignFixtureRoles } = require('./support/fixture-roles');
const { waitForBlockedTableQuery } = require('./support/postgres-lock');
const auctionService = require('../src/modules/auctions/auction.service');
const bidService = require('../src/modules/bids/bid.service');
const rentalService = require('../src/modules/rentals/rental.service');
const changeService = require('../src/modules/rentals/rental-change.service');
const paymentService = require('../src/modules/payments/payment.service');
const walletService = require('../src/modules/wallets/wallet.service');

// Races between money and schedule operations that the other suites exercise one at a time:
// each case fires real concurrent transactions and then checks the invariants, not a fixed winner.
const f = {
  seller: randomUUID(),
  buyer: randomUUID(),
  otherBuyer: randomUUID(),
  category: randomUUID(),
  assets: Array.from({ length: 6 }, () => randomUUID()),
  request: randomUUID(),
  auction: randomUUID()
};
const auth = (userId, role) => ({ userId, roles: [role] });
const buyerAuth = auth(f.buyer, 'BUYER');
const otherAuth = auth(f.otherBuyer, 'BUYER');
const sellerAuth = auth(f.seller, 'VENDOR');
const user = (id) => ({ id, roles: ['BUYER'], verificationStatus: 'VERIFIED' });
const HOUR = 3600000;
const RATE = 100000;
const base = new Date(Math.ceil(Date.now() / HOUR) * HOUR + 48 * HOUR);
const at = (hours) => new Date(base.getTime() + hours * HOUR);
const fulfilled = (results) => results.filter((result) => result.status === 'fulfilled');

async function balanceOf(userId) {
  return Number((await prisma.wallet.findFirst({ where: { userId } })).balance);
}

async function windowCovering(assetId, startAt, endAt) {
  return prisma.assetAvailability.findFirst({
    where: { assetId, status: 'AVAILABLE', startAt: { lte: startAt }, endAt: { gte: endAt } }
  });
}

async function book(actor, assetId, startHour, endHour) {
  const window = await windowCovering(assetId, at(startHour), at(endHour));
  return rentalService.create(actor, user(actor.userId), {
    availabilityId: window.id,
    startAt: at(startHour),
    endAt: at(endHour)
  });
}

function pay(actor, rentalId) {
  return paymentService.create(
    actor,
    user(actor.userId),
    { targetType: 'RENTAL_ORDER', targetId: rentalId },
    randomUUID()
  );
}

// No two live reservations of a single-unit listing may share an instant.
async function expectNoOverlap(assetId) {
  const reserved = await prisma.assetAvailability.findMany({
    where: { assetId, status: 'RESERVED' },
    orderBy: { startAt: 'asc' }
  });
  for (let index = 1; index < reserved.length; index += 1) {
    expect(+reserved[index].startAt).toBeGreaterThanOrEqual(+reserved[index - 1].endAt);
  }
  return reserved;
}

describe('PostgreSQL money and schedule invariants under concurrent requests', () => {
  beforeAll(async () => {
    await prisma.user.createMany({
      data: [f.seller, f.buyer, f.otherBuyer].map((id) => ({
        id,
        name: 'Integrity race identity',
        email: `${id}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      }))
    });
    await assignFixtureRoles(prisma, [
      [f.buyer, 'BUYER'],
      [f.otherBuyer, 'BUYER'],
      [f.seller, 'VENDOR']
    ]);
    await prisma.category.create({
      data: {
        id: f.category,
        name: 'Generic race resource',
        slug: `race-${f.category}`,
        durationUnit: 'hour',
        status: 'ACTIVE'
      }
    });
    for (const id of f.assets) {
      await prisma.asset.create({
        data: {
          id,
          ownerId: f.seller,
          categoryId: f.category,
          name: 'Race resource',
          assetType: 'OTHER',
          status: 'ACTIVE',
          baseLocation: 'Jakarta',
          metadata: { rentalPricing: { unitPriceAmount: RATE } }
        }
      });
      await prisma.assetAvailability.create({
        data: {
          assetId: id,
          status: 'AVAILABLE',
          startAt: at(0),
          endAt: at(96),
          priceAmount: RATE,
          currency: 'IDR'
        }
      });
    }
  });

  afterAll(async () => {
    const ids = [f.buyer, f.otherBuyer, f.seller];
    const onAssets = { assetId: { in: f.assets } };
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
    await prisma.rentalChangeRequest.deleteMany({ where: { rentalOrder: onAssets } });
    await prisma.walletTransaction.deleteMany({ where: { userId: { in: ids } } });
    await prisma.idempotencyRecord.deleteMany({ where: { userId: { in: ids } } });
    await prisma.payment.deleteMany({ where: { payerId: { in: ids } } });
    await prisma.orderTimelineEvent.deleteMany({
      where: { OR: [{ rentalOrder: onAssets }, { order: { auctionId: f.auction } }] }
    });
    await prisma.rentalOrder.deleteMany({ where: onAssets });
    await prisma.order.deleteMany({ where: { auctionId: f.auction } });
    await prisma.bid.deleteMany({ where: { auctionId: f.auction } });
    await prisma.auction.deleteMany({ where: { id: f.auction } });
    await prisma.serviceRequest.deleteMany({ where: { id: f.request } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.assetAvailability.deleteMany({ where: onAssets });
    await prisma.asset.deleteMany({ where: { id: { in: f.assets } } });
    await prisma.category.deleteMany({ where: { id: f.category } });
    await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it('holds one Buyer to three unpaid bookings even when five arrive together on different listings', async () => {
    const attempts = await Promise.allSettled(
      f.assets.slice(0, 5).map((assetId) => book(buyerAuth, assetId, 2, 3))
    );
    const created = fulfilled(attempts);
    expect(created).toHaveLength(3);
    for (const refused of attempts.filter((result) => result.status === 'rejected')) {
      expect(refused.reason).toMatchObject({ statusCode: 409 });
    }
    expect(await prisma.rentalOrder.count({ where: { buyerId: f.buyer, status: 'PENDING_PAYMENT' } })).toBe(
      3
    );
    for (const { value } of created) await rentalService.cancel(value.id, buyerAuth);
    // Every refused or cancelled attempt gave its slot back whole.
    for (const assetId of f.assets) {
      expect(await windowCovering(assetId, at(0), at(96))).not.toBeNull();
    }
  });

  it('keeps the wallet ledger an unbroken chain while top-ups and payments interleave', async () => {
    await walletService.topUp(buyerAuth, { amount: 1000000, currency: 'IDR' }, randomUUID());
    const rentals = [];
    for (const [index, hours] of [1, 2, 3].entries()) {
      rentals.push(await book(buyerAuth, f.assets[index], 2, 2 + hours));
    }
    const topUps = [11000, 23000, 37000, 53000];
    const results = await Promise.allSettled([
      ...rentals.map((rental) => pay(buyerAuth, rental.id)),
      ...topUps.map((amount) => walletService.topUp(buyerAuth, { amount, currency: 'IDR' }, randomUUID()))
    ]);
    expect(
      results
        .filter((result) => result.status === 'rejected')
        .map((result) => ({
          code: result.reason.code,
          meta: result.reason.meta,
          message: result.reason.message
        }))
    ).toEqual([]);
    expect(fulfilled(results)).toHaveLength(7);

    const expected = 1000000 - 6 * RATE + topUps.reduce((sum, amount) => sum + amount, 0);
    expect(await balanceOf(f.buyer)).toBe(expected);

    const ledger = await prisma.walletTransaction.findMany({ where: { userId: f.buyer } });
    expect(ledger).toHaveLength(8);
    const byBefore = new Map();
    for (const row of ledger) {
      const delta = Number(row.balanceAfter) - Number(row.balanceBefore);
      expect(Math.abs(delta)).toBe(Number(row.amount));
      expect(delta > 0).toBe(row.type !== 'PAYMENT');
      // Each prior balance is the starting point of exactly one entry: no two entries were
      // computed from the same stale balance.
      expect(byBefore.has(Number(row.balanceBefore))).toBe(false);
      byBefore.set(Number(row.balanceBefore), row);
    }
    let cursor = 0;
    for (let step = 0; step < ledger.length; step += 1) {
      const next = byBefore.get(cursor);
      expect(next).toBeDefined();
      cursor = Number(next.balanceAfter);
    }
    expect(cursor).toBe(expected);
    expect(await prisma.payment.count({ where: { payerId: f.buyer, status: 'SUCCEEDED' } })).toBe(3);
  });

  it('settles a schedule change once when the same acceptance is sent twice at the same time', async () => {
    const rental = await book(buyerAuth, f.assets[3], 2, 4);
    await pay(buyerAuth, rental.id);
    const before = await balanceOf(f.buyer);
    const proposal = await changeService.propose(rental.id, buyerAuth, { startAt: at(10), endAt: at(13) });
    expect(proposal.priceDifference).toBe(RATE);

    const answers = await Promise.allSettled([
      changeService.accept(rental.id, proposal.id, sellerAuth),
      changeService.accept(rental.id, proposal.id, sellerAuth)
    ]);
    expect(fulfilled(answers)).toHaveLength(1);
    expect(answers.find((result) => result.status === 'rejected').reason).toMatchObject({ statusCode: 409 });
    expect(await balanceOf(f.buyer)).toBe(before - RATE);
    const moved = await prisma.rentalOrder.findUnique({ where: { id: rental.id } });
    expect(moved).toMatchObject({ bookingStartAt: at(10), bookingEndAt: at(13) });
    expect(Number(moved.priceAmount)).toBe(3 * RATE);
    const reserved = await expectNoOverlap(f.assets[3]);
    expect(reserved.map((slot) => [+slot.startAt, +slot.endAt])).toEqual([[+at(10), +at(13)]]);
  });

  it('either moves the order or lets the proposer withdraw, never both', async () => {
    const rental = await prisma.rentalOrder.findFirst({
      where: { assetId: f.assets[3], status: 'CONFIRMED' }
    });
    const before = await balanceOf(f.buyer);
    const proposal = await changeService.propose(rental.id, buyerAuth, { startAt: at(20), endAt: at(24) });

    const [accepted, withdrawn] = await Promise.allSettled([
      changeService.accept(rental.id, proposal.id, sellerAuth),
      changeService.withdraw(rental.id, proposal.id, buyerAuth)
    ]);
    expect([accepted.status, withdrawn.status].filter((status) => status === 'fulfilled')).toHaveLength(1);

    const current = await prisma.rentalOrder.findUnique({ where: { id: rental.id } });
    const request = await prisma.rentalChangeRequest.findUnique({ where: { id: proposal.id } });
    if (accepted.status === 'fulfilled') {
      expect(request.status).toBe('ACCEPTED');
      expect(current).toMatchObject({ bookingStartAt: at(20), bookingEndAt: at(24) });
      expect(await balanceOf(f.buyer)).toBe(before - RATE);
    } else {
      expect(request.status).toBe('WITHDRAWN');
      expect(current).toMatchObject({ bookingStartAt: at(10), bookingEndAt: at(13) });
      expect(await balanceOf(f.buyer)).toBe(before);
    }
    const reserved = await expectNoOverlap(f.assets[3]);
    expect(reserved).toHaveLength(1);
    expect(+reserved[0].startAt).toBe(+current.bookingStartAt);
  });

  it('gives a contested interval to the accepted change or to the other Buyer, not to both', async () => {
    const rental = await book(buyerAuth, f.assets[4], 2, 4);
    await pay(buyerAuth, rental.id);
    await walletService.topUp(otherAuth, { amount: 1000000, currency: 'IDR' }, randomUUID());
    const before = await balanceOf(f.buyer);
    const proposal = await changeService.propose(rental.id, buyerAuth, { startAt: at(30), endAt: at(32) });
    expect(proposal.priceDifference).toBe(0);

    const [accepted, rival] = await Promise.allSettled([
      changeService.accept(rental.id, proposal.id, sellerAuth),
      book(otherAuth, f.assets[4], 30, 32)
    ]);
    expect([accepted.status, rival.status].filter((status) => status === 'fulfilled')).toHaveLength(1);

    const current = await prisma.rentalOrder.findUnique({ where: { id: rental.id } });
    if (accepted.status === 'fulfilled') {
      expect(current).toMatchObject({ bookingStartAt: at(30), bookingEndAt: at(32) });
      expect(rival.reason).toMatchObject({ statusCode: 409 });
    } else {
      // The paid order keeps its original reservation when the move loses.
      expect(accepted.reason).toMatchObject({ statusCode: 409 });
      expect(current).toMatchObject({ bookingStartAt: at(2), bookingEndAt: at(4) });
      expect((await prisma.rentalChangeRequest.findUnique({ where: { id: proposal.id } })).status).toBe(
        'PENDING'
      );
    }
    expect(await balanceOf(f.buyer)).toBe(before);
    const reserved = await expectNoOverlap(f.assets[4]);
    expect(reserved).toHaveLength(accepted.status === 'fulfilled' ? 1 : 2);
    const paid = reserved.find((slot) => slot.id === current.availabilityId);
    expect([+paid.startAt, +paid.endAt]).toEqual([+current.bookingStartAt, +current.bookingEndAt]);
  });

  it('lets one Buyer award a reverse offer and book the same listing directly at the same moment', async () => {
    const listing = f.assets[5];
    await prisma.serviceRequest.create({
      data: {
        id: f.request,
        buyerId: f.buyer,
        categoryId: f.category,
        requestType: 'OTHER',
        title: 'Race request',
        startAt: at(50),
        endAt: at(52),
        maxBudget: 500000,
        status: 'ON_AUCTION'
      }
    });
    await prisma.auction.create({
      data: {
        id: f.auction,
        creatorId: f.buyer,
        serviceRequestId: f.request,
        title: 'Race reverse auction',
        auctionType: 'REVERSE',
        status: 'OPEN',
        startAt: new Date(Date.now() - 60000),
        endAt: new Date(Date.now() + 3600000),
        startingPrice: 500000
      }
    });
    const offer = await bidService.create(
      sellerAuth,
      { id: f.seller, roles: ['VENDOR'], verificationStatus: 'VERIFIED' },
      { auctionId: f.auction, assetId: listing, amount: 300000 }
    );
    const window = await windowCovering(listing, at(60), at(61));

    // Hold the listing so both requests queue on it: the booking first, the award second.
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const holder = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "assets" WHERE "id" = CAST(${listing} AS uuid) FOR UPDATE`;
        await gate;
      },
      { timeout: 15000 }
    );
    const booking = rentalService
      .create(buyerAuth, user(f.buyer), { availabilityId: window.id, startAt: at(60), endAt: at(61) })
      .then(
        (value) => ({ status: 'fulfilled', value }),
        (reason) => ({ status: 'rejected', reason })
      );
    await waitForBlockedTableQuery(prisma, 'assets', 5000, 1);
    const award = auctionService.selectWinner(f.auction, buyerAuth, offer.id).then(
      (value) => ({ status: 'fulfilled', value }),
      (reason) => ({ status: 'rejected', reason })
    );
    await waitForBlockedTableQuery(prisma, 'assets', 5000, 2);
    release();
    await holder;
    const [booked, awarded] = await Promise.all([booking, award]);

    // Different hours of a free listing: neither request has a reason to fail.
    expect(booked.reason?.message).toBeUndefined();
    expect(awarded.reason?.message).toBeUndefined();
    const reserved = await expectNoOverlap(listing);
    expect(reserved.map((slot) => [+slot.startAt, +slot.endAt])).toEqual([
      [+at(50), +at(52)],
      [+at(60), +at(61)]
    ]);
  });
});
