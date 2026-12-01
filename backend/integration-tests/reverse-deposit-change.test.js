const { randomUUID } = require('node:crypto');
const prisma = require('../src/config/prisma');
const { assignFixtureRoles } = require('./support/fixture-roles');
const bids = require('../src/modules/bids/bid.service');
const auctions = require('../src/modules/auctions/auction.service');
const allocations = require('../src/modules/auctions/auction-allocation.service');
const groups = require('../src/modules/order-groups/order-group.service');
const orders = require('../src/modules/orders/order.service');
const changes = require('../src/modules/orders/order-change.service');
const payments = require('../src/modules/payments/payment.service');
const wallets = require('../src/modules/wallets/wallet.service');
const { waitForBlockedTableQuery } = require('./support/postgres-lock');

// Reverse orders carry the Seller's simulated deposit (frozen with the offer, returned in full on
// completion) and may move to another schedule only when both parties agree.
const HOUR = 3600000;
const auth = (id, role = 'BUYER') => ({ userId: id, roles: [role] });
const user = (id, role = 'BUYER') => ({ id, roles: [role], verificationStatus: 'VERIFIED' });
const basePolicy = {
  listingApprovalRequired: false,
  sellerKybRequired: false,
  buyerKycRequired: false,
  buyerKycThresholdAmount: null,
  defaultCurrency: 'IDR',
  paymentSimulationMode: 'WALLET'
};
let f;
let config;
let previousPolicy;

const balance = async () => Number((await prisma.wallet.findUnique({ where: { userId: f.buyer } })).balance);

async function openAuction(startAt, endAt, { quantity = 1, mode = 'SINGLE_SELLER', biddingEndsAt } = {}) {
  const requestId = randomUUID();
  const auctionId = randomUUID();
  await prisma.serviceRequest.create({
    data: {
      id: requestId,
      buyerId: f.buyer,
      categoryId: f.category,
      title: 'Synthetic deposit need',
      requestType: 'OTHER',
      startAt,
      endAt,
      quantity,
      fulfillmentMode: mode,
      maxBudget: 5000000,
      status: 'ON_AUCTION'
    }
  });
  await prisma.auction.create({
    data: {
      id: auctionId,
      creatorId: f.buyer,
      serviceRequestId: requestId,
      title: 'Synthetic deposit auction',
      auctionType: 'REVERSE',
      startAt: new Date(Date.now() - 60000),
      // Bids close before the service starts, as the offer rules require.
      endAt: biddingEndsAt || new Date(Math.min(Date.now() + HOUR, +startAt - 1000)),
      startingPrice: 5000000,
      status: 'OPEN'
    }
  });
  return auctionId;
}

async function awardedOrder(startAt, endAt) {
  const auctionId = await openAuction(startAt, endAt);
  const bid = await bids.create(auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
    auctionId,
    assetId: f.asset,
    amount: 1000000
  });
  await auctions.selectWinner(auctionId, auth(f.buyer), bid.id);
  return { bid, order: await prisma.order.findFirst({ where: { auctionId } }) };
}

async function paid(order) {
  await payments.create(
    auth(f.buyer),
    user(f.buyer),
    { targetType: 'AUCTION_ORDER', targetId: order.id },
    randomUUID()
  );
  return prisma.order.findUnique({ where: { id: order.id }, include: { payment: true } });
}

describe('PostgreSQL Reverse deposit and both-parties schedule change', () => {
  beforeAll(async () => {
    const existing = await prisma.marketplaceConfig.findFirst({ orderBy: { createdAt: 'asc' } });
    previousPolicy = existing
      ? Object.fromEntries(Object.keys(basePolicy).map((key) => [key, existing[key]]))
      : null;
    config = existing
      ? await prisma.marketplaceConfig.update({ where: { id: existing.id }, data: basePolicy })
      : await prisma.marketplaceConfig.create({ data: basePolicy });
  });
  beforeEach(async () => {
    await prisma.marketplaceConfig.update({ where: { id: config.id }, data: basePolicy });
    f = Object.fromEntries(
      ['buyer', 'seller', 'seller2', 'admin', 'asset', 'asset2', 'category'].map((key) => [key, randomUUID()])
    );
    await prisma.user.createMany({
      data: [f.buyer, f.seller, f.seller2, f.admin].map((id) => ({
        id,
        name: 'Synthetic deposit identity',
        email: id + '@example.test',
        passwordHash: 'not-a-login',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED'
      }))
    });
    await assignFixtureRoles(prisma, [
      [f.buyer, 'BUYER'],
      [f.seller, 'VENDOR'],
      [f.seller2, 'VENDOR'],
      [f.admin, 'ADMIN']
    ]);
    await prisma.category.create({
      data: {
        id: f.category,
        name: 'Synthetic deposit units',
        slug: f.category,
        durationUnit: 'hour',
        status: 'ACTIVE'
      }
    });
    for (const [id, ownerId, totalQuantity] of [
      [f.asset, f.seller, 1],
      [f.asset2, f.seller2, 2]
    ]) {
      await prisma.asset.create({
        data: {
          id,
          ownerId,
          categoryId: f.category,
          name: 'Deposit unit',
          assetType: 'OTHER',
          status: 'ACTIVE',
          totalQuantity,
          baseLocation: 'Jakarta',
          metadata: { rentalPricing: { unitPriceAmount: 100000, depositAmount: 50000, currency: 'IDR' } }
        }
      });
    }
    await wallets.topUp(auth(f.buyer), { amount: 5000000, currency: 'IDR' }, randomUUID());
  });
  afterEach(async () => {
    const actors = [f.buyer, f.seller, f.seller2, f.admin];
    const auctionWhere = { auction: { creatorId: f.buyer } };
    await prisma.notification.deleteMany({ where: { userId: { in: actors } } });
    await prisma.orderChangeRequest.deleteMany({ where: { order: auctionWhere } });
    await prisma.orderTimelineEvent.deleteMany({ where: { order: auctionWhere } });
    await prisma.walletTransaction.deleteMany({ where: { userId: { in: actors } } });
    await prisma.payment.deleteMany({ where: { payerId: { in: actors } } });
    await prisma.idempotencyRecord.deleteMany({ where: { userId: { in: actors } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: actors } } });
    await prisma.order.deleteMany({ where: auctionWhere });
    await prisma.orderGroup.deleteMany({ where: { buyerId: f.buyer } });
    await prisma.bid.deleteMany({ where: { bidderId: { in: actors } } });
    await prisma.auction.deleteMany({ where: { creatorId: f.buyer } });
    await prisma.serviceRequest.deleteMany({ where: { buyerId: f.buyer } });
    await prisma.asset.deleteMany({ where: { ownerId: { in: actors } } });
    await prisma.category.deleteMany({ where: { id: f.category } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: actors } } });
    await prisma.user.deleteMany({ where: { id: { in: actors } } });
  });
  afterAll(async () => {
    if (config) {
      if (previousPolicy)
        await prisma.marketplaceConfig.update({ where: { id: config.id }, data: previousPolicy });
      else await prisma.marketplaceConfig.delete({ where: { id: config.id } });
    }
    await prisma.$disconnect();
  });

  it('freezes the listing deposit with the offer, charges it and returns it on completion', async () => {
    const startAt = new Date(Date.now() + 8000);
    const { bid, order } = await awardedOrder(startAt, new Date(+startAt + HOUR));
    expect(bid.offerSnapshot.depositPerUnit).toBe(50000);
    // A later listing edit does not change the frozen deposit.
    await prisma.asset.update({
      where: { id: f.asset },
      data: { metadata: { rentalPricing: { unitPriceAmount: 100000, depositAmount: 900000 } } }
    });
    expect(Number(order.depositAmount)).toBe(50000);
    const confirmed = await paid(order);
    expect(Number(confirmed.payment.amount)).toBe(1050000);
    expect(confirmed.payment.receiptSnapshot.transaction.pricing).toMatchObject({
      rentAmount: 1000000,
      depositAmount: 50000,
      depositPolicy: 'SIMULATED_RETURNED_IN_FULL_ON_COMPLETION'
    });
    expect(await balance()).toBe(3950000);

    await new Promise((resolve) => setTimeout(resolve, Math.max(0, +startAt - Date.now() + 200)));
    const completed = await orders.complete(order.id, auth(f.admin, 'ADMIN'), {
      completionNote: 'Layanan selesai dikerjakan sesuai jadwal.'
    });
    expect(completed.status).toBe('COMPLETED');
    expect(completed.depositRefundedAt).not.toBeNull();
    expect(await balance()).toBe(4000000);
    const refunds = await prisma.walletTransaction.findMany({ where: { userId: f.buyer, type: 'REFUND' } });
    expect(refunds.map((row) => Number(row.amount))).toEqual([50000]);
    // The deposit is frozen in the database too.
    await expect(
      prisma.order.update({ where: { id: order.id }, data: { depositAmount: 1 } })
    ).rejects.toThrow(/immutable/);
  });

  it('moves a paid order and settles a higher agreed price only after the other party accepts', async () => {
    const startAt = new Date(Date.now() + 48 * HOUR);
    const { order } = await awardedOrder(startAt, new Date(+startAt + 4 * HOUR));
    await paid(order);
    const later = new Date(+startAt + 24 * HOUR);
    const proposal = await changes.propose(order.id, auth(f.seller, 'VENDOR'), {
      startAt: later,
      endAt: new Date(+later + 6 * HOUR),
      amount: 1200000,
      note: 'Unit baru kembali dari proyek lain.'
    });
    expect(proposal).toMatchObject({ status: 'PENDING', previousAmount: 1000000, amountDifference: 200000 });
    await expect(changes.accept(order.id, proposal.id, auth(f.seller, 'VENDOR'))).rejects.toMatchObject({
      statusCode: 403
    });
    await expect(
      changes.propose(order.id, auth(f.buyer), { startAt: later, endAt: new Date(+later + HOUR) })
    ).rejects.toMatchObject({ statusCode: 409 });
    // Nothing moves before the answer.
    expect(+(await prisma.order.findUnique({ where: { id: order.id } })).bookingStartAt).toBe(+startAt);

    await changes.accept(order.id, proposal.id, auth(f.buyer), { note: 'Setuju.' });
    const moved = await prisma.order.findUnique({
      where: { id: order.id },
      include: { payment: true, availability: true }
    });
    expect(+moved.bookingStartAt).toBe(+later);
    expect(Number(moved.amount)).toBe(1200000);
    expect(Number(moved.unitPriceAmount)).toBe(1200000);
    expect(Number(moved.payment.amount)).toBe(1050000);
    expect(moved.availability).toMatchObject({ status: 'RESERVED' });
    expect(+moved.availability.startAt).toBe(+later);
    expect(await balance()).toBe(3750000);
    // The old interval is free again and the database refuses an edit no accepted request backs.
    expect(
      await prisma.assetAvailability.count({
        where: {
          assetId: f.asset,
          status: 'RESERVED',
          startAt: { lt: new Date(+startAt + 4 * HOUR) },
          endAt: { gt: startAt }
        }
      })
    ).toBe(0);
    await expect(
      prisma.order.update({ where: { id: order.id }, data: { amount: 1, unitPriceAmount: 1 } })
    ).rejects.toThrow(/immutable/);
  });

  it('does not complete/refund an old schedule while an accepted new schedule is committing', async () => {
    const startAt = new Date(Date.now() + 48 * HOUR);
    const later = new Date(+startAt + 24 * HOUR);
    const { order } = await awardedOrder(startAt, new Date(+startAt + HOUR));
    await paid(order);
    const proposal = await changes.propose(order.id, auth(f.seller, 'VENDOR'), {
      startAt: later,
      endAt: new Date(+later + HOUR),
      amount: 1000000
    });
    let signalReady, release;
    const ready = new Promise((resolve) => {
      signalReady = resolve;
    });
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const transaction = prisma.$transaction.bind(prisma);
    const spy = jest.spyOn(prisma, '$transaction').mockImplementationOnce((operation) =>
      transaction(
        async (tx) => {
          const result = await operation(tx);
          signalReady();
          await gate;
          return result;
        },
        { timeout: 10000 }
      )
    );
    const accepting = changes.accept(order.id, proposal.id, auth(f.buyer));
    let completing;
    try {
      await Promise.race([
        ready,
        accepting.then(() => {
          throw new Error('Expected the acceptance transaction gate');
        })
      ]);
      spy.mockRestore();
      // Move only the process clock across the original service start; never rewrite paid rows.
      jest.useFakeTimers({
        advanceTimers: true,
        doNotFake: [
          'nextTick',
          'queueMicrotask',
          'setImmediate',
          'clearImmediate',
          'setTimeout',
          'clearTimeout',
          'setInterval',
          'clearInterval',
          'performance',
          'hrtime'
        ]
      });
      jest.setSystemTime(new Date(+startAt + 1000));
      completing = orders.complete(order.id, auth(f.admin, 'ADMIN'), {
        completionNote: 'Pelaksanaan diuji bersamaan dengan perubahan.'
      });
      const outcome = completing.then(
        () => null,
        (error) => error
      );
      await waitForBlockedTableQuery(prisma, 'orders');
      release();
      await accepting;
      expect(await outcome).toMatchObject({ statusCode: 409 });
      const current = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
      expect(current.status).toBe('CONFIRMED');
      expect(+current.bookingStartAt).toBe(+later);
      expect(current.depositRefundedAt).toBeNull();
      expect(await prisma.walletTransaction.count({ where: { userId: f.buyer, type: 'REFUND' } })).toBe(0);
    } finally {
      release();
      spy.mockRestore();
      await Promise.allSettled([accepting, completing].filter(Boolean));
      jest.useRealTimers();
    }
  });

  it('returns the difference for a cheaper schedule and keeps the order when rejected', async () => {
    const startAt = new Date(Date.now() + 48 * HOUR);
    const { order } = await awardedOrder(startAt, new Date(+startAt + 4 * HOUR));
    await paid(order);
    const shorter = await changes.propose(order.id, auth(f.buyer), {
      startAt,
      endAt: new Date(+startAt + 2 * HOUR),
      amount: 700000
    });
    await changes.accept(order.id, shorter.id, auth(f.seller, 'VENDOR'));
    expect(await balance()).toBe(4250000);

    const rejected = await changes.propose(order.id, auth(f.buyer), {
      startAt: new Date(+startAt + 5 * HOUR),
      endAt: new Date(+startAt + 7 * HOUR)
    });
    await changes.reject(order.id, rejected.id, auth(f.seller, 'VENDOR'), { note: 'Unit dipakai.' });
    const kept = await prisma.order.findUnique({ where: { id: order.id } });
    expect(+kept.bookingEndAt).toBe(+startAt + 2 * HOUR);
    expect(Number(kept.amount)).toBe(700000);
    const { items } = await changes.list(order.id, auth(f.buyer));
    expect(items.map((item) => item.status)).toEqual(['REJECTED', 'ACCEPTED']);
  });

  it('rolls back the move when the wallet is short or KYC now applies to the new total', async () => {
    const startAt = new Date(Date.now() + 48 * HOUR);
    const { order } = await awardedOrder(startAt, new Date(+startAt + 4 * HOUR));
    await paid(order);
    const later = new Date(+startAt + 24 * HOUR);
    const pricey = await changes.propose(order.id, auth(f.seller, 'VENDOR'), {
      startAt: later,
      endAt: new Date(+later + 4 * HOUR),
      amount: 4990000
    });
    await expect(changes.accept(order.id, pricey.id, auth(f.buyer))).rejects.toMatchObject({
      statusCode: 409
    });
    await changes.withdraw(order.id, pricey.id, auth(f.seller, 'VENDOR'));

    await prisma.marketplaceConfig.update({
      where: { id: config.id },
      data: { buyerKycRequired: true, buyerKycThresholdAmount: 1500000 }
    });
    await prisma.user.update({ where: { id: f.buyer }, data: { verificationStatus: 'UNVERIFIED' } });
    const kyc = await changes.propose(order.id, auth(f.seller, 'VENDOR'), {
      startAt: later,
      endAt: new Date(+later + 4 * HOUR),
      amount: 1500000
    });
    await expect(changes.accept(order.id, kyc.id, auth(f.buyer))).rejects.toMatchObject({ statusCode: 403 });

    const kept = await prisma.order.findUnique({ where: { id: order.id }, include: { availability: true } });
    expect(+kept.bookingStartAt).toBe(+startAt);
    expect(Number(kept.amount)).toBe(1000000);
    expect(kept.availability.status).toBe('RESERVED');
    expect(await balance()).toBe(3950000);
  });

  it('charges deposits in one group checkout and refuses to move one Seller share alone', async () => {
    const startAt = new Date(Date.now() + 48 * HOUR);
    const auctionId = await openAuction(startAt, new Date(+startAt + 4 * HOUR), {
      quantity: 3,
      mode: 'MULTI_SELLER'
    });
    const one = await bids.create(auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
      auctionId,
      assetId: f.asset,
      quantity: 1,
      amount: 1000000
    });
    const two = await bids.create(auth(f.seller2, 'VENDOR'), user(f.seller2, 'VENDOR'), {
      auctionId,
      assetId: f.asset2,
      priceBasis: 'PER_UNIT',
      unitOfferAmount: 900000,
      quantity: 2
    });
    const preview = await allocations.preview(auctionId, auth(f.buyer), {
      allocations: [{ bidId: one.id }, { bidId: two.id, quantity: 2 }]
    });
    expect(preview).toMatchObject({ totalAmount: 2800000, depositAmount: 150000, canConfirm: true });
    const { orderGroupId, orderIds } = await allocations.confirm(auctionId, auth(f.buyer), {
      allocations: [{ bidId: one.id }, { bidId: two.id, quantity: 2 }]
    });
    const deposits = await prisma.order.findMany({
      where: { orderGroupId },
      select: { depositAmount: true }
    });
    expect(deposits.map((row) => Number(row.depositAmount)).sort((a, b) => a - b)).toEqual([50000, 100000]);
    await groups.pay(auth(f.buyer), user(f.buyer), orderGroupId, randomUUID());
    expect(await balance()).toBe(5000000 - 2950000);
    await expect(
      changes.propose(orderIds[0], auth(f.buyer), {
        startAt: new Date(+startAt + HOUR),
        endAt: new Date(+startAt + 5 * HOUR)
      })
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});
