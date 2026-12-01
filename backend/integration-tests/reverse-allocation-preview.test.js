const { randomUUID } = require('node:crypto');
const bcrypt = require('bcrypt');
const http = require('supertest');
const prisma = require('../src/config/prisma');
const app = require('../src/app');
const { assignFixtureRoles } = require('./support/fixture-roles');
const bids = require('../src/modules/bids/bid.service');
const auctions = require('../src/modules/auctions/auction.service');
const requests = require('../src/modules/service-requests/service-request.service');
const allocations = require('../src/modules/auctions/auction-allocation.service');
const rentals = require('../src/modules/rentals/rental.service');
const maintenance = require('../src/modules/inventory-maintenance/inventory-maintenance.service');
const pools = require('../src/modules/inventory-pools/inventory-pool.service');

const startAt = new Date('2099-10-21T02:00Z');
const endAt = new Date('2099-10-21T10:00Z');
const at = (hours) => new Date(+startAt + hours * 3600000);
const period = (from, to, quantity) => ({
  startAt: at(from).toISOString(),
  endAt: at(to).toISOString(),
  quantity
});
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

async function quote(seller = f.seller, assetId = f.asset, extra = {}) {
  return bids.create(auth(seller, 'VENDOR'), user(seller, 'VENDOR'), {
    auctionId: f.auction,
    assetId,
    quantity: 2,
    amount: 1500000,
    ...extra
  });
}
async function standardQuotes() {
  const unit = await quote(f.seller, f.asset, {
    priceBasis: 'PER_UNIT',
    unitOfferAmount: 1000000,
    amount: undefined,
    quantity: 4
  });
  const fixed = await quote(f.seller2, f.asset2);
  return { unit, fixed, selections: [{ bidId: unit.id, quantity: 4 }, { bidId: fixed.id }] };
}
const preview = (selections, actor = auth(f.buyer)) =>
  allocations.preview(f.auction, actor, { allocations: selections });
async function state() {
  return {
    auction: await prisma.auction.findUnique({ where: { id: f.auction } }),
    request: await prisma.serviceRequest.findUnique({ where: { id: f.request } }),
    bids: await prisma.bid.findMany({ where: { auctionId: f.auction }, orderBy: { id: 'asc' } }),
    slots: await prisma.assetAvailability.findMany({
      where: { asset: { ownerId: { in: [f.seller, f.seller2] } } },
      orderBy: { id: 'asc' }
    }),
    orders: await prisma.order.count({ where: { auctionId: f.auction } }),
    payments: await prisma.payment.count({ where: { payerId: f.buyer } }),
    wallet: await prisma.wallet.findUnique({ where: { userId: f.buyer } }),
    notices: await prisma.notification.count({ where: { userId: { in: [f.buyer, f.seller, f.seller2] } } }),
    audits: await prisma.auditLog.count({ where: { actorId: { in: [f.buyer, f.seller, f.seller2] } } })
  };
}

describe('PostgreSQL partial quotes and read-only buyer allocation preview', () => {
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
      ['buyer', 'otherBuyer', 'seller', 'seller2', 'asset', 'asset2', 'category', 'request', 'auction'].map(
        (key) => [key, randomUUID()]
      )
    );
    await prisma.user.createMany({
      data: [f.buyer, f.otherBuyer, f.seller, f.seller2].map((id) => ({
        id,
        name: 'Synthetic allocation identity',
        email: id + '@example.test',
        passwordHash: 'not-a-login',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED'
      }))
    });
    await assignFixtureRoles(prisma, [
      [f.buyer, 'BUYER'],
      [f.otherBuyer, 'BUYER'],
      [f.seller, 'VENDOR'],
      [f.seller2, 'VENDOR']
    ]);
    await prisma.category.create({
      data: {
        id: f.category,
        name: 'Synthetic allocation units',
        slug: f.category,
        durationUnit: 'hour',
        status: 'ACTIVE'
      }
    });
    for (const [id, ownerId] of [
      [f.asset, f.seller],
      [f.asset2, f.seller2]
    ]) {
      await prisma.asset.create({
        data: {
          id,
          ownerId,
          categoryId: f.category,
          name: 'Interchangeable allocation units',
          assetType: 'OTHER',
          status: 'ACTIVE',
          totalQuantity: 7,
          baseLocation: 'Jakarta',
          metadata: { rentalPricing: { unitPriceAmount: 200000, currency: 'IDR' } }
        }
      });
      const slot = await prisma.assetAvailability.create({
        data: {
          assetId: id,
          startAt: at(-24),
          endAt: at(48),
          status: 'AVAILABLE',
          priceAmount: 200000,
          currency: 'IDR'
        }
      });
      if (id === f.asset) f.slot = slot.id;
    }
    await prisma.serviceRequest.create({
      data: {
        id: f.request,
        buyerId: f.buyer,
        categoryId: f.category,
        title: 'Synthetic six to seven unit event',
        requestType: 'OTHER',
        startAt,
        endAt,
        quantity: 6,
        maxQuantity: 7,
        fulfillmentMode: 'MULTI_SELLER',
        maxBudget: 8000000,
        status: 'ON_AUCTION'
      }
    });
    await prisma.auction.create({
      data: {
        id: f.auction,
        creatorId: f.buyer,
        serviceRequestId: f.request,
        title: 'Synthetic allocation auction',
        auctionType: 'REVERSE',
        startAt: new Date(Date.now() - 60000),
        endAt: new Date(Date.now() + 3600000),
        startingPrice: 8000000,
        status: 'OPEN'
      }
    });
  });
  afterEach(async () => {
    const actors = [f.buyer, f.otherBuyer, f.seller, f.seller2];
    await prisma.notification.deleteMany({ where: { userId: { in: actors } } });
    await prisma.orderTimelineEvent.deleteMany({ where: { actorId: { in: actors } } });
    await prisma.payment.deleteMany({ where: { payerId: { in: actors } } });
    await prisma.walletTransaction.deleteMany({ where: { userId: { in: actors } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: actors } } });
    await prisma.order.deleteMany({ where: { auction: { creatorId: { in: actors } } } });
    await prisma.rentalOrder.deleteMany({ where: { buyerId: { in: actors } } });
    await prisma.bid.deleteMany({ where: { bidderId: { in: actors } } });
    await prisma.auction.deleteMany({ where: { creatorId: { in: actors } } });
    await prisma.serviceRequest.deleteMany({ where: { buyerId: { in: actors } } });
    await prisma.asset.deleteMany({ where: { ownerId: { in: actors } } });
    await prisma.inventoryPool.deleteMany({ where: { ownerId: { in: actors } } });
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

  it('persists explicit full-interval unit pricing and previews a complete combination without side effects', async () => {
    const { unit, fixed, selections } = await standardQuotes();
    expect(unit).toMatchObject({
      amount: 4000000,
      quantity: 4,
      priceBasis: 'PER_UNIT',
      unitOfferAmount: 1000000
    });
    expect(fixed).toMatchObject({ amount: 1500000, priceBasis: 'FIXED_PACKAGE', unitOfferAmount: null });
    const before = await state();
    const result = await preview(selections);
    expect(result).toMatchObject({
      previewOnly: true,
      canConfirm: true,
      totalAmount: 5500000,
      complete: true,
      withinBudget: true,
      issues: []
    });
    expect(result.coverage).toMatchObject([{ minimumQuantity: 6, maximumQuantity: 7, allocatedQuantity: 6 }]);
    expect(await state()).toEqual(before);
    expect(await preview(selections)).toEqual(result);
  });
  it('prices a selected subset only for a per-unit quote and refuses to split a fixed package', async () => {
    const { unit, fixed } = await standardQuotes();
    const result = await preview([{ bidId: unit.id, quantity: 3 }, { bidId: fixed.id }]);
    expect(result).toMatchObject({
      totalAmount: 4500000,
      complete: false,
      issues: [{ code: 'QUANTITY_SHORTAGE', missingQuantity: 1 }]
    });
    await expect(preview([{ bidId: fixed.id, quantity: 1 }])).rejects.toMatchObject({ statusCode: 409 });
    await expect(preview([{ bidId: unit.id, quantity: 5 }])).rejects.toMatchObject({ statusCode: 409 });
  });
  it('reports excess supply or a combined budget overrun without dropping chosen bids', async () => {
    const unit = await quote(f.seller, f.asset, {
      quantity: 7,
      priceBasis: 'PER_UNIT',
      unitOfferAmount: 1200000,
      amount: undefined
    });
    const fixed = await quote(f.seller2, f.asset2);
    const result = await preview([{ bidId: unit.id }, { bidId: fixed.id }]);
    expect(result).toMatchObject({ complete: false, withinBudget: false, totalAmount: 9900000 });
    expect(result.issues.map((issue) => issue.code)).toEqual(['QUANTITY_EXCESS', 'BUDGET_EXCEEDED']);
    expect(result.allocations).toHaveLength(2);
    const fitting = await preview([{ bidId: unit.id, quantity: 6 }]);
    expect(fitting).toMatchObject({ complete: true, withinBudget: true, totalAmount: 7200000 });
  });
  it('validates every phased interval and preserves fixed package totals', async () => {
    const required = [period(0, 2, 2), period(2, 6, 4), period(6, 8, 2)];
    await prisma.serviceRequest.update({
      where: { id: f.request },
      data: { quantity: 4, maxQuantity: null, quantityPeriods: required }
    });
    const one = await quote(f.seller, f.asset, {
      quantity: 2,
      quantityPeriods: [period(0, 2, 1), period(2, 6, 2), period(6, 8, 1)],
      amount: 1000000
    });
    const two = await quote(f.seller2, f.asset2, { quantity: 1, amount: 500000 });
    const short = await preview([{ bidId: one.id }, { bidId: two.id }]);
    expect(short.issues).toMatchObject([
      { code: 'QUANTITY_SHORTAGE', missingQuantity: 1, startAt: at(2), endAt: at(6) }
    ]);
    const complement = await quote(f.seller2, f.asset2, {
      quantity: 2,
      amount: 1000000,
      quantityPeriods: one.quantityPeriods
    });
    expect(await preview([{ bidId: one.id }, { bidId: complement.id }])).toMatchObject({
      complete: true,
      totalAmount: 2000000
    });
    await expect(
      quote(f.seller, f.asset, {
        quantity: 2,
        priceBasis: 'PER_UNIT',
        unitOfferAmount: 500000,
        amount: undefined
      })
    ).rejects.toMatchObject({ statusCode: 400 });
  });
  it('rejects phased offers with invented boundaries or excess quantity on a low-demand interval', async () => {
    await prisma.serviceRequest.update({
      where: { id: f.request },
      data: {
        quantity: 4,
        maxQuantity: null,
        quantityPeriods: [period(0, 2, 2), period(2, 6, 4), period(6, 8, 2)]
      }
    });
    await expect(quote(f.seller, f.asset, { quantity: 3 })).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      quote(f.seller, f.asset, { quantity: 2, quantityPeriods: [period(0, 3, 1), period(3, 8, 2)] })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(await prisma.bid.count({ where: { auctionId: f.auction } })).toBe(0);
  });
  it('does not allow incomplete or unit-priced new-mode offers through legacy single-winner checkout', async () => {
    const { unit, fixed } = await standardQuotes();
    const full = await quote(f.seller, f.asset, { quantity: 6, amount: 5000000 });
    const before = await state();
    await expect(auctions.selectWinner(f.auction, auth(f.buyer), unit.id)).rejects.toMatchObject({
      statusCode: 409
    });
    await expect(auctions.selectWinner(f.auction, auth(f.buyer), fixed.id)).rejects.toMatchObject({
      statusCode: 409
    });
    await expect(auctions.selectWinner(f.auction, auth(f.buyer), full.id)).rejects.toMatchObject({
      statusCode: 409
    });
    expect(await state()).toEqual(before);
  });
  it('leaves existing single-winner requirements and fixed-price award behavior unchanged', async () => {
    await prisma.serviceRequest.update({
      where: { id: f.request },
      data: { fulfillmentMode: 'SINGLE_SELLER' }
    });
    await expect(quote()).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      quote(f.seller, f.asset, {
        quantity: 6,
        priceBasis: 'PER_UNIT',
        unitOfferAmount: 100000,
        amount: undefined
      })
    ).rejects.toMatchObject({ statusCode: 400 });
    const full = await quote(f.seller, f.asset, { quantity: 6, amount: 5000000 });
    expect(full.priceBasis).toBeUndefined();
    await expect(preview([{ bidId: full.id }])).rejects.toMatchObject({ statusCode: 409 });
    const awarded = await auctions.selectWinner(f.auction, auth(f.buyer), full.id);
    expect(awarded.order.amount).toBe(5000000);
  });
  it('rechecks combined shared-pool demand instead of trusting each bid in isolation', async () => {
    await prisma.asset.updateMany({ where: { id: { in: [f.asset, f.asset2] } }, data: { totalQuantity: 5 } });
    const pool = await pools.create(auth(f.seller, 'VENDOR'), {
      physicalReference: f.asset,
      name: 'Synthetic shared supply',
      totalQuantity: 5
    });
    await pools.link(pool.id, auth(f.seller, 'VENDOR'), f.asset);
    await prisma.asset.update({ where: { id: f.asset2 }, data: { ownerId: f.seller } });
    await pools.link(pool.id, auth(f.seller, 'VENDOR'), f.asset2);
    const a = await quote(f.seller, f.asset, { quantity: 4, amount: 2000000 });
    const b = await quote(f.seller, f.asset2, { quantity: 2, amount: 2000000 });
    const before = await state();
    await expect(preview([{ bidId: a.id }, { bidId: b.id }])).rejects.toMatchObject({ statusCode: 409 });
    expect(await state()).toEqual(before);
  });
  it('rechecks maintenance, operational padding and existing reservations after bids were submitted', async () => {
    const { selections } = await standardQuotes();
    await maintenance.create(f.asset, auth(f.seller, 'VENDOR'), {
      clientRequestId: randomUUID(),
      startAt,
      endAt,
      quantity: 4,
      reason: 'Synthetic allocation maintenance'
    });
    await expect(preview(selections)).rejects.toMatchObject({ statusCode: 409 });
  });
  it('validates actual operating sessions and preparation start without reserving stock', async () => {
    const { selections } = await standardQuotes();
    await prisma.assetAvailability.updateMany({
      where: { assetId: f.asset, status: 'AVAILABLE' },
      data: {
        operatingHours: {
          timeZone: 'Asia/Jakarta',
          daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
          opensAt: '10:00',
          closesAt: '17:00'
        }
      }
    });
    await expect(preview(selections)).rejects.toMatchObject({ statusCode: 409 });
  });
  it('rejects mixed schedules, but clearly reports a consistent agreed alternative schedule', async () => {
    const one = await quote(f.seller, f.asset, { quantity: 4, amount: 2000000 });
    const other = await quote(f.seller2, f.asset2, { offeredStartAt: at(1), offeredEndAt: at(9) });
    await expect(preview([{ bidId: one.id }, { bidId: other.id }])).rejects.toMatchObject({
      statusCode: 409
    });
    const shifted = await quote(f.seller, f.asset, {
      quantity: 4,
      amount: 2000000,
      offeredStartAt: at(1),
      offeredEndAt: at(9)
    });
    expect(await preview([{ bidId: shifted.id }, { bidId: other.id }])).toMatchObject({
      complete: true,
      scheduleAdjusted: true,
      bookingStartAt: at(1),
      bookingEndAt: at(9)
    });
  });
  it('rejects preparation that has already passed after the Seller changes a future offer policy', async () => {
    const now = Date.now();
    await prisma.serviceRequest.update({
      where: { id: f.request },
      data: {
        startAt: new Date(now + 5 * 60000),
        endAt: new Date(now + 65 * 60000)
      }
    });
    await prisma.auction.update({ where: { id: f.auction }, data: { endAt: new Date(now + 60000) } });
    const { selections } = await standardQuotes();
    await prisma.asset.update({ where: { id: f.asset }, data: { bufferBeforeMinutes: 15 } });
    await expect(preview(selections)).rejects.toMatchObject({ statusCode: 409 });
  });
  it.each(['SELLER_SUSPENDED', 'SELLER_KYB', 'ASSET_PAUSED', 'CATEGORY_ARCHIVED', 'WITHDRAWN'])(
    'rejects stale eligibility %s',
    async (change) => {
      const { selections, fixed } = await standardQuotes();
      if (change === 'SELLER_SUSPENDED')
        await prisma.user.update({ where: { id: f.seller2 }, data: { status: 'SUSPENDED' } });
      if (change === 'SELLER_KYB') {
        await prisma.user.update({ where: { id: f.seller2 }, data: { verificationStatus: 'UNVERIFIED' } });
        await prisma.marketplaceConfig.update({
          where: { id: config.id },
          data: { sellerKybRequired: true }
        });
      }
      if (change === 'ASSET_PAUSED')
        await prisma.asset.update({ where: { id: f.asset2 }, data: { status: 'INACTIVE' } });
      if (change === 'CATEGORY_ARCHIVED')
        await prisma.category.update({ where: { id: f.category }, data: { status: 'ARCHIVED' } });
      if (change === 'WITHDRAWN') await bids.withdraw(fixed.id, auth(f.seller2, 'VENDOR'));
      await expect(preview(selections)).rejects.toMatchObject({
        statusCode: change === 'SELLER_KYB' ? 403 : 409
      });
    }
  );
  it('gates Buyer KYC on the combined selected amount, including the exact threshold', async () => {
    const { unit, fixed, selections } = await standardQuotes();
    await prisma.user.update({ where: { id: f.buyer }, data: { verificationStatus: 'UNVERIFIED' } });
    await prisma.marketplaceConfig.update({
      where: { id: config.id },
      data: { buyerKycThresholdAmount: 5500000 }
    });
    await expect(preview(selections)).rejects.toMatchObject({ statusCode: 403 });
    expect(await preview([{ bidId: unit.id, quantity: 3 }, { bidId: fixed.id }])).toMatchObject({
      totalAmount: 4500000,
      complete: false
    });
  });
  it('validates actual HTTP permissions, schemas and privacy without accepting forged prices', async () => {
    const { selections, unit } = await standardQuotes();
    const password = 'Local-Allocation-Preview-2099!';
    const loginAs = async (id) => {
      const identity = await prisma.user.update({
        where: { id },
        data: { passwordHash: await bcrypt.hash(password, 12), emailVerifiedAt: new Date() }
      });
      const login = await http(app).post('/api/v1/auth/login').send({ email: identity.email, password });
      expect(login.status).toBe(200);
      return login.body.data.tokens.accessToken;
    };
    const buyer = await loginAs(f.buyer);
    const outsider = await loginAs(f.otherBuyer);
    const seller = await loginAs(f.seller);
    const bidBody = {
      auctionId: f.auction,
      assetId: f.asset,
      priceBasis: 'PER_UNIT',
      quantity: 3,
      unitOfferAmount: 10
    };
    expect(
      (
        await http(app)
          .post('/api/v1/bids')
          .auth(seller, { type: 'bearer' })
          .send({ ...bidBody, amount: 1 })
      ).status
    ).toBe(400);
    expect(
      (
        await http(app)
          .post('/api/v1/bids')
          .auth(seller, { type: 'bearer' })
          .send({ ...bidBody, unitOfferAmount: true })
      ).status
    ).toBe(400);
    const unitQuote = await http(app).post('/api/v1/bids').auth(seller, { type: 'bearer' }).send(bidBody);
    expect(unitQuote.status).toBe(201);
    // Same Seller and listing: the HTTP quote revises the earlier unit quote (decision 2026-11-11).
    expect(unitQuote.body.data).toMatchObject({
      priceBasis: 'PER_UNIT',
      unitOfferAmount: 10,
      amount: 30,
      revisedBidIds: [unit.id]
    });
    const ranked = await http(app)
      .get('/api/v1/bids?auctionId=' + f.auction + '&status=ACTIVE')
      .auth(buyer, { type: 'bearer' });
    expect(ranked.body.data.items.map((entry) => entry.amount)).toEqual([30, 1500000]);
    const restored = await quote(f.seller, f.asset, {
      priceBasis: 'PER_UNIT',
      unitOfferAmount: 1000000,
      amount: undefined,
      quantity: 4
    });
    selections[0] = { bidId: restored.id, quantity: 4 };
    const url = '/api/v1/auctions/' + f.auction + '/allocation-preview';
    expect((await http(app).post(url).send({ allocations: selections })).status).toBe(401);
    expect(
      (await http(app).post(url).auth(seller, { type: 'bearer' }).send({ allocations: selections })).status
    ).toBe(403);
    expect(
      (await http(app).post(url).auth(outsider, { type: 'bearer' }).send({ allocations: selections })).status
    ).toBe(403);
    for (const body of [
      { allocations: [{ bidId: restored.id }, { bidId: restored.id }] },
      { allocations: [{ bidId: restored.id, quantity: '2' }] },
      { allocations: [{ bidId: restored.id, amount: 1 }] },
      { allocations: selections, buyerId: f.otherBuyer },
      { allocations: [] }
    ])
      expect((await http(app).post(url).auth(buyer, { type: 'bearer' }).send(body)).status).toBe(400);
    const result = await http(app)
      .post(url)
      .auth(buyer, { type: 'bearer' })
      .send({ allocations: selections });
    expect(result.status).toBe(200);
    expect(result.body.data).toMatchObject({
      previewOnly: true,
      canConfirm: true,
      complete: true,
      totalAmount: 5500000
    });
    expect(JSON.stringify(result.body)).not.toContain('inventoryPoolId');
    expect(JSON.stringify(result.body)).not.toContain('passwordHash');
  });
  it('enforces unit-price integrity and immutability even for raw DB writes', async () => {
    const { unit } = await standardQuotes();
    await expect(prisma.bid.update({ where: { id: unit.id }, data: { amount: 1 } })).rejects.toThrow(
      'immutable'
    );
    await expect(
      prisma.bid.create({
        data: {
          auctionId: f.auction,
          bidderId: f.seller,
          assetId: f.asset,
          quantity: 2,
          priceBasis: 'PER_UNIT',
          unitOfferAmount: 1000000,
          amount: 1,
          offeredStartAt: startAt,
          offeredEndAt: endAt
        }
      })
    ).rejects.toThrow('bid_price_basis_valid');
    await bids.withdraw(unit.id, auth(f.seller, 'VENDOR'));
  });
  it('keeps a preview read staleable: a later real booking can consume its previously available capacity', async () => {
    const { selections } = await standardQuotes();
    await preview(selections);
    await rentals.create(auth(f.otherBuyer), user(f.otherBuyer), {
      availabilityId: f.slot,
      startAt,
      endAt,
      quantity: 4
    });
    await expect(preview(selections)).rejects.toMatchObject({ statusCode: 409 });
  });
  it('persists the new request mode through the ordinary draft API service', async () => {
    const created = await requests.create(auth(f.buyer), user(f.buyer), {
      categoryId: f.category,
      requestType: 'OTHER',
      title: 'Synthetic opt-in mode draft',
      startAt,
      endAt,
      quantity: 6,
      fulfillmentMode: 'MULTI_SELLER'
    });
    expect(created.fulfillmentMode).toBe('MULTI_SELLER');
    const changed = await requests.update(created.id, auth(f.buyer), user(f.buyer), {
      fulfillmentMode: 'SINGLE_SELLER'
    });
    expect(changed.fulfillmentMode).toBeUndefined();
  });
});
