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
const availabilityService = require('../src/modules/availabilities/availability.service');
const rentalService = require('../src/modules/rentals/rental.service');
const bidService = require('../src/modules/bids/bid.service');
const auctionService = require('../src/modules/auctions/auction.service');
const orderService = require('../src/modules/orders/order.service');
const paymentService = require('../src/modules/payments/payment.service');
const walletService = require('../src/modules/wallets/wallet.service');
const { openScheduledReverseAuctions } = require('../src/modules/auctions/auction-scheduler.service');
const { list: opportunities } = require('../src/modules/auctions/seller-opportunity.service');

const fixtures = [];
const auth = (userId, role) => ({ userId, roles: [role] });
const user = (id, role) => ({ id, roles: [role], verificationStatus: 'VERIFIED' });

async function fixture() {
  const f = {
    seller: randomUUID(),
    buyer: randomUUID(),
    asset: randomUUID(),
    category: randomUUID(),
    request: randomUUID(),
    auction: randomUUID()
  };
  fixtures.push(f);
  await prisma.user.createMany({
    data: [f.seller, f.buyer].map((id) => ({
      id,
      name: 'Stabilization test identity',
      email: `${id}@example.test`,
      passwordHash: 'integration-test-only',
      verificationStatus: 'VERIFIED',
      status: 'ACTIVE'
    }))
  });
  await assignFixtureRoles(prisma, [
    [f.buyer, 'BUYER'],
    [f.seller, 'VENDOR']
  ]);
  await prisma.category.create({
    data: {
      id: f.category,
      name: 'Generic stabilization resource',
      slug: `stabilization-${f.category}`,
      durationUnit: 'hour',
      status: 'ACTIVE'
    }
  });
  await prisma.asset.create({
    data: {
      id: f.asset,
      ownerId: f.seller,
      categoryId: f.category,
      name: 'Stabilization resource',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Jakarta',
      metadata: { rentalPricing: { unitPriceAmount: 150000 } }
    }
  });
  return f;
}

async function supply(f, extra = {}) {
  return prisma.assetAvailability.create({
    data: {
      assetId: f.asset,
      status: 'AVAILABLE',
      startAt: new Date('2099-01-01T00:00:00Z'),
      endAt: new Date('2099-04-01T00:00:00Z'),
      priceAmount: 150000,
      currency: 'IDR',
      notes: 'Original supply notes',
      ...extra
    }
  });
}

describe('PostgreSQL marketplace stabilization', () => {
  afterAll(async () => {
    for (const f of fixtures) {
      await prisma.notification.deleteMany({ where: { userId: { in: [f.buyer, f.seller] } } });
      await prisma.walletTransaction.deleteMany({ where: { userId: f.buyer } });
      await prisma.idempotencyRecord.deleteMany({ where: { userId: f.buyer } });
      await prisma.payment.deleteMany({ where: { payerId: f.buyer } });
      await prisma.orderTimelineEvent.deleteMany({ where: { rentalOrder: { assetId: f.asset } } });
      await prisma.orderTimelineEvent.deleteMany({ where: { order: { assetId: f.asset } } });
      await prisma.order.deleteMany({ where: { assetId: f.asset } });
      await prisma.rentalOrder.deleteMany({ where: { assetId: f.asset } });
      await prisma.auditLog.deleteMany({
        where: { OR: [{ actorId: { in: [f.buyer, f.seller] } }, { entityId: f.auction }] }
      });
      await prisma.bid.deleteMany({ where: { auctionId: f.auction } });
      await prisma.auction.deleteMany({ where: { id: f.auction } });
      await prisma.serviceRequest.deleteMany({ where: { id: f.request } });
      await prisma.asset.deleteMany({ where: { id: f.asset } });
      await prisma.category.deleteMany({ where: { id: f.category } });
      await prisma.wallet.deleteMany({ where: { userId: f.buyer } });
      await prisma.user.deleteMany({ where: { id: { in: [f.seller, f.buyer] } } });
    }
    await prisma.$disconnect();
  });

  it('completes a paid direct booking through its Seller after real elapsed time, without Admin override', async () => {
    const f = await fixture();
    const now = Date.now();
    const startAt = new Date(now + 4000);
    const endAt = new Date(now + 6000);
    const slot = await supply(f, { startAt, endAt });
    const buyerAuth = auth(f.buyer, 'BUYER');
    const sellerAuth = auth(f.seller, 'VENDOR');
    const rental = await rentalService.create(buyerAuth, user(f.buyer, 'BUYER'), {
      availabilityId: slot.id,
      startAt,
      endAt
    });
    await walletService.topUp(buyerAuth, { amount: 500000, currency: 'IDR' }, randomUUID());
    await paymentService.create(
      buyerAuth,
      user(f.buyer, 'BUYER'),
      {
        targetType: 'RENTAL_ORDER',
        targetId: rental.id
      },
      randomUUID()
    );
    await expect(
      rentalService.complete(rental.id, sellerAuth, {
        completionNote: 'Synthetic timing test; no physical service.'
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, endAt.getTime() - Date.now()) + 100));
    const completed = await rentalService.complete(rental.id, sellerAuth, {
      completionNote: 'Synthetic timing test; no physical service.'
    });
    expect(completed.status).toBe('COMPLETED');
    const event = await prisma.orderTimelineEvent.findFirst({
      where: { rentalOrderId: rental.id, eventType: 'COMPLETED' }
    });
    expect(event.actorId).toBe(f.seller);
    expect(event.metadata.reason).toBe('SELLER_COMPLETION');
  });

  it('completes the awarded paid reverse order through its Seller after real elapsed time', async () => {
    const f = await fixture();
    const now = Date.now();
    const startAt = new Date(now + 4000);
    const endAt = new Date(now + 6000);
    const buyerAuth = auth(f.buyer, 'BUYER');
    const sellerAuth = auth(f.seller, 'VENDOR');
    await prisma.serviceRequest.create({
      data: {
        id: f.request,
        buyerId: f.buyer,
        categoryId: f.category,
        requestType: 'OTHER',
        title: 'Elapsed-time completion test',
        status: 'ON_AUCTION',
        startAt,
        endAt,
        maxBudget: 300000
      }
    });
    await prisma.auction.create({
      data: {
        id: f.auction,
        creatorId: f.buyer,
        serviceRequestId: f.request,
        title: 'Timed reverse order',
        auctionType: 'REVERSE',
        status: 'OPEN',
        startAt: new Date(now - 1000),
        endAt: new Date(now + 2000),
        startingPrice: 300000
      }
    });
    const bid = await bidService.create(sellerAuth, user(f.seller, 'VENDOR'), {
      auctionId: f.auction,
      assetId: f.asset,
      amount: 250000
    });
    const selected = await auctionService.selectWinner(f.auction, buyerAuth, bid.id);
    await expect(orderService.acknowledge(selected.order.id, sellerAuth)).rejects.toMatchObject({
      statusCode: 409
    });
    await walletService.topUp(buyerAuth, { amount: 500000, currency: 'IDR' }, randomUUID());
    await paymentService.create(
      buyerAuth,
      user(f.buyer, 'BUYER'),
      {
        targetType: 'AUCTION_ORDER',
        targetId: selected.order.id
      },
      randomUUID()
    );
    await expect(orderService.acknowledge(selected.order.id, buyerAuth)).rejects.toMatchObject({
      statusCode: 403
    });
    const acknowledgements = await Promise.all([
      orderService.acknowledge(selected.order.id, sellerAuth, { note: 'Operator siap.' }),
      orderService.acknowledge(selected.order.id, sellerAuth, { note: 'Operator siap.' })
    ]);
    expect(acknowledgements[0].sellerAcknowledgedAt).toEqual(acknowledgements[1].sellerAcknowledgedAt);
    expect(acknowledgements[0]).toMatchObject({
      status: 'CONFIRMED',
      amount: 250000,
      sellerAcknowledgementNote: 'Operator siap.'
    });
    expect(
      await prisma.orderTimelineEvent.count({
        where: { orderId: selected.order.id, metadata: { path: ['reason'], equals: 'SELLER_ACKNOWLEDGED' } }
      })
    ).toBe(1);
    expect(
      await prisma.notification.count({
        where: { referenceId: selected.order.id, type: 'ORDER_ACKNOWLEDGED' }
      })
    ).toBe(2);
    await expect(
      orderService.complete(selected.order.id, sellerAuth, {
        completionNote: 'Synthetic timing test; no physical service.'
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, endAt.getTime() - Date.now()) + 100));
    const completed = await orderService.complete(selected.order.id, sellerAuth, {
      completionNote: 'Synthetic timing test; no physical service.'
    });
    expect(completed.status).toBe('COMPLETED');
    const event = await prisma.orderTimelineEvent.findFirst({
      where: { orderId: selected.order.id, eventType: 'COMPLETED' }
    });
    expect(event.actorId).toBe(f.seller);
    expect(event.metadata.reason).toBe('SELLER_COMPLETION');
  });

  it('activates once with competing workers, becomes discoverable and accepts a bid, then hides after deadline', async () => {
    const f = await fixture();
    await prisma.serviceRequest.create({
      data: {
        id: f.request,
        buyerId: f.buyer,
        categoryId: f.category,
        requestType: 'OTHER',
        title: 'Scheduled request',
        status: 'ON_AUCTION',
        startAt: new Date('2099-02-01T02:00:00Z'),
        endAt: new Date('2099-02-01T03:00:00Z'),
        maxBudget: 300000
      }
    });
    const now = new Date();
    await prisma.auction.create({
      data: {
        id: f.auction,
        creatorId: f.buyer,
        serviceRequestId: f.request,
        title: 'Scheduled stabilization',
        auctionType: 'REVERSE',
        status: 'SCHEDULED',
        startAt: new Date(now.getTime() - 1000),
        endAt: new Date(now.getTime() + 600000),
        startingPrice: 300000
      }
    });
    await Promise.all([openScheduledReverseAuctions({ now }), openScheduledReverseAuctions({ now })]);
    expect((await prisma.auction.findUnique({ where: { id: f.auction } })).status).toBe('OPEN');
    expect(await prisma.auditLog.count({ where: { entityId: f.auction, action: 'AUCTION_AUTO_OPEN' } })).toBe(
      1
    );
    const result = await opportunities(auth(f.seller, 'VENDOR'), { categoryId: f.category });
    expect(result.items.map((item) => item.auction.id)).toContain(f.auction);
    const offer = await bidService.create(auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
      auctionId: f.auction,
      assetId: f.asset,
      amount: 250000
    });
    expect(offer.amount).toBe(250000);
    await prisma.auction.update({ where: { id: f.auction }, data: { endAt: new Date(now.getTime() - 1) } });
    expect((await opportunities(auth(f.seller, 'VENDOR'), { categoryId: f.category })).items).toHaveLength(0);
  });

  it('splits only available supply and preserves original tariff, notes and operating hours', async () => {
    const f = await fixture();
    const operatingHours = {
      timeZone: 'Asia/Jakarta',
      daysOfWeek: [1, 2, 3, 4, 5],
      opensAt: '09:00',
      closesAt: '17:00'
    };
    const original = await supply(f, { operatingHours });
    const startAt = new Date('2099-02-02T03:00:00Z');
    const endAt = new Date('2099-02-02T04:00:00Z');
    await availabilityService.create(f.asset, auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
      status: 'BLOCKED',
      startAt,
      endAt,
      notes: 'Maintenance'
    });
    const active = await prisma.assetAvailability.findMany({
      where: { assetId: f.asset, status: { not: 'CANCELLED' } },
      orderBy: { startAt: 'asc' }
    });
    expect(active.map((item) => item.status)).toEqual(['AVAILABLE', 'BLOCKED', 'AVAILABLE']);
    expect(active[0]).toMatchObject({
      startAt: original.startAt,
      endAt: startAt,
      notes: original.notes,
      operatingHours
    });
    expect(active[2]).toMatchObject({ startAt: endAt, endAt: original.endAt, operatingHours });
    expect(Number(active[0].priceAmount)).toBe(150000);
    expect(Number(active[2].priceAmount)).toBe(150000);
  });

  it('allows only one concurrent maintenance request over the same time', async () => {
    const f = await fixture();
    await supply(f);
    const payload = {
      status: 'BLOCKED',
      startAt: new Date('2099-02-02T03:00:00Z'),
      endAt: new Date('2099-02-02T04:00:00Z')
    };
    const results = await Promise.allSettled([
      availabilityService.create(f.asset, auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), payload),
      availabilityService.create(f.asset, auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), payload)
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason.statusCode).toBe(409);
    expect(await prisma.assetAvailability.count({ where: { assetId: f.asset, status: 'BLOCKED' } })).toBe(1);
  });

  it('resolves concurrent booking versus maintenance without overwriting the winning interval', async () => {
    const f = await fixture();
    const original = await supply(f);
    const startAt = new Date('2099-02-02T03:00:00Z');
    const endAt = new Date('2099-02-02T04:00:00Z');
    const results = await Promise.allSettled([
      rentalService.create(auth(f.buyer, 'BUYER'), user(f.buyer, 'BUYER'), {
        availabilityId: original.id,
        startAt,
        endAt
      }),
      availabilityService.create(f.asset, auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
        status: 'BLOCKED',
        startAt,
        endAt
      })
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason.statusCode).toBe(409);
    const occupied = await prisma.assetAvailability.findMany({
      where: {
        assetId: f.asset,
        status: { in: ['RESERVED', 'BLOCKED'] },
        startAt: { lt: endAt },
        endAt: { gt: startAt }
      }
    });
    expect(occupied).toHaveLength(1);
  });
});
