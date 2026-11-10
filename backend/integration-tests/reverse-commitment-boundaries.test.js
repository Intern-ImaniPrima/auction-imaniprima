const { randomUUID } = require('node:crypto');
const bcrypt = require('bcrypt');
const request = require('supertest');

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
const app = require('../src/app');
const { assignFixtureRoles } = require('./support/fixture-roles');
const { waitForBlockedTableQuery } = require('./support/postgres-lock');
const requests = require('../src/modules/service-requests/service-request.service');
const auctions = require('../src/modules/auctions/auction.service');
const bids = require('../src/modules/bids/bid.service');

const startAt = new Date('2099-10-20T02:00:00Z');
const endAt = new Date('2099-10-20T05:00:00Z');
let f;
const auth = (userId, role = 'BUYER') => ({ userId, roles: [role] });
const actor = (id, role = 'BUYER') => ({ id, roles: [role], verificationStatus: 'VERIFIED' });
const payload = (extra = {}) => ({
  requestType: 'OTHER',
  title: 'Synthetic resource commitment',
  startAt,
  endAt,
  maxBudget: 500000,
  currency: 'IDR',
  ...extra
});

async function legacyAuction(categoryId = f.category, status = 'OPEN') {
  const request = await prisma.serviceRequest.create({
    data: {
      buyerId: f.buyer,
      categoryId,
      ...payload(),
      status: status === 'DRAFT' ? 'OPEN' : 'ON_AUCTION'
    }
  });
  const auction = await prisma.auction.create({
    data: {
      creatorId: f.buyer,
      serviceRequestId: request.id,
      title: request.title,
      auctionType: 'REVERSE',
      status,
      startAt: new Date(Date.now() - 60000),
      endAt: new Date(Date.now() + 3600000),
      startingPrice: 500000
    }
  });
  return { request, auction };
}

async function legacyBid(auctionId, assetId = null) {
  return prisma.bid.create({
    data: { auctionId, bidderId: f.seller, assetId, amount: 400000, currency: 'IDR' }
  });
}

async function expectUncommitted({ request, auction }, bid = null) {
  expect(await prisma.order.count({ where: { auctionId: auction.id } })).toBe(0);
  expect(await prisma.assetAvailability.count({ where: { assetId: f.asset } })).toBe(0);
  expect(await prisma.payment.count({ where: { payerId: f.buyer } })).toBe(0);
  expect(await prisma.walletTransaction.count({ where: { userId: f.buyer } })).toBe(0);
  expect(await prisma.notification.count({ where: { userId: { in: [f.buyer, f.seller] } } })).toBe(0);
  expect((await prisma.auction.findUniqueOrThrow({ where: { id: auction.id } })).status).toBe(auction.status);
  expect((await prisma.serviceRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe(
    request.status
  );
  if (bid) expect((await prisma.bid.findUniqueOrThrow({ where: { id: bid.id } })).status).toBe('ACTIVE');
}

describe('PostgreSQL mandatory reverse commitment boundaries', () => {
  beforeEach(async () => {
    f = {
      buyer: randomUUID(),
      seller: randomUUID(),
      category: randomUUID(),
      otherCategory: randomUUID(),
      asset: randomUUID()
    };
    await prisma.user.createMany({
      data: [f.buyer, f.seller].map((id) => ({
        id,
        name: 'Synthetic commitment identity',
        email: `${id}@example.test`,
        passwordHash: 'integration-only-not-login',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED'
      }))
    });
    await assignFixtureRoles(prisma, [
      [f.buyer, 'BUYER'],
      [f.seller, 'VENDOR']
    ]);
    await prisma.category.createMany({
      data: [f.category, f.otherCategory].map((id) => ({
        id,
        slug: id,
        name: 'Commitment fixture',
        status: 'ACTIVE',
        durationUnit: 'hour'
      }))
    });
    await prisma.asset.create({
      data: {
        id: f.asset,
        ownerId: f.seller,
        categoryId: f.category,
        name: 'Internal commitment resource',
        assetType: 'OTHER',
        status: 'INVENTORY',
        baseLocation: 'Jakarta',
        metadata: { rentalPricing: { unitPriceAmount: 150000, currency: 'IDR' } }
      }
    });
  });

  afterEach(async () => {
    const ids = [f.buyer, f.seller];
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
    await prisma.orderTimelineEvent.deleteMany({ where: { order: { buyerId: f.buyer } } });
    await prisma.order.deleteMany({ where: { buyerId: f.buyer } });
    await prisma.bid.deleteMany({ where: { bidderId: f.seller } });
    await prisma.auction.deleteMany({ where: { creatorId: f.buyer } });
    await prisma.serviceRequest.deleteMany({ where: { buyerId: f.buyer } });
    await prisma.asset.deleteMany({ where: { id: f.asset } });
    await prisma.category.deleteMany({ where: { id: { in: [f.category, f.otherCategory] } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  });
  afterAll(async () => prisma.$disconnect());

  it('rejects direct OPEN creation without category at the state-aware service boundary', async () => {
    await expect(
      requests.create(auth(f.buyer), actor(f.buyer), payload({ status: 'OPEN' }))
    ).rejects.toMatchObject({
      statusCode: 400
    });
    expect(await prisma.serviceRequest.count({ where: { buyerId: f.buyer } })).toBe(0);
  });

  it('returns an actionable category error through authenticated HTTP, without creating a request', async () => {
    const password = `Synthetic-${randomUUID()}!`;
    const buyer = await prisma.user.update({
      where: { id: f.buyer },
      data: { passwordHash: await bcrypt.hash(password, 12), emailVerifiedAt: new Date() }
    });
    const login = await request(app).post('/api/v1/auth/login').send({ email: buyer.email, password });
    expect(login.status).toBe(200);
    const response = await request(app)
      .post('/api/v1/service-requests')
      .auth(login.body.data.tokens.accessToken, { type: 'bearer' })
      .send(payload({ status: 'OPEN' }));
    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Pilih kategori layanan sebelum membuka atau menerbitkan kebutuhan.');
    expect(await prisma.serviceRequest.count({ where: { buyerId: f.buyer } })).toBe(0);
  });

  it('retains an uncategorized draft, rejects opening it, and allows explicit repair', async () => {
    const draft = await requests.create(auth(f.buyer), actor(f.buyer), payload());
    expect(draft.categoryId).toBeNull();
    await expect(requests.open(draft.id, auth(f.buyer), actor(f.buyer))).rejects.toMatchObject({
      statusCode: 400
    });
    expect((await requests.getById(draft.id, auth(f.buyer))).status).toBe('DRAFT');
    await requests.update(draft.id, auth(f.buyer), actor(f.buyer), { categoryId: f.category });
    expect((await requests.open(draft.id, auth(f.buyer), actor(f.buyer))).status).toBe('OPEN');
  });

  it('cannot remove the category from an already OPEN request', async () => {
    const request = await requests.create(
      auth(f.buyer),
      actor(f.buyer),
      payload({ categoryId: f.category, status: 'OPEN' })
    );
    await expect(
      requests.update(request.id, auth(f.buyer), actor(f.buyer), { categoryId: null })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect((await requests.getById(request.id, auth(f.buyer))).categoryId).toBe(f.category);
  });

  it.each([null, 'ARCHIVED'])(
    'does not publish a legacy request with invalid category %s',
    async (categoryState) => {
      const context = await legacyAuction(categoryState ? f.category : null, 'DRAFT');
      if (categoryState)
        await prisma.category.update({ where: { id: f.category }, data: { status: categoryState } });
      await expect(auctions.publish(context.auction.id, auth(f.buyer), actor(f.buyer))).rejects.toMatchObject(
        { statusCode: categoryState ? 409 : 400 }
      );
      await expectUncommitted(context);
    }
  );

  it.each([false, true])(
    'rejects new bids on an uncategorized legacy request (resource supplied: %s)',
    async (withAsset) => {
      const context = await legacyAuction(null);
      await expect(
        bids.create(auth(f.seller, 'VENDOR'), actor(f.seller, 'VENDOR'), {
          auctionId: context.auction.id,
          ...(withAsset ? { assetId: f.asset } : {}),
          amount: 400000
        })
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(await prisma.bid.count({ where: { auctionId: context.auction.id } })).toBe(0);
      await expectUncommitted(context);
    }
  );

  it('rejects new OPEN requests and bids when their selected category has been archived', async () => {
    const context = await legacyAuction();
    await prisma.category.update({ where: { id: f.category }, data: { status: 'ARCHIVED' } });
    await expect(
      requests.create(auth(f.buyer), actor(f.buyer), payload({ categoryId: f.category, status: 'OPEN' }))
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Kategori kebutuhan tidak aktif. Pilih kategori layanan yang aktif.'
    });
    await expect(
      bids.create(auth(f.seller, 'VENDOR'), actor(f.seller, 'VENDOR'), {
        auctionId: context.auction.id,
        assetId: f.asset,
        amount: 400000
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(await prisma.bid.count({ where: { auctionId: context.auction.id } })).toBe(0);
    expect(await prisma.serviceRequest.count({ where: { buyerId: f.buyer } })).toBe(1);
    await expectUncommitted(context);
  });

  it('requires an explicit resource for a categorized reverse bid with a clear recovery message', async () => {
    const context = await legacyAuction();
    await expect(
      bids.create(auth(f.seller, 'VENDOR'), actor(f.seller, 'VENDOR'), {
        auctionId: context.auction.id,
        amount: 400000
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Pilih aset atau listing yang akan ditawarkan sebelum mengirim penawaran.'
    });
    await expectUncommitted(context);
  });

  it.each(['MISSING_ASSET', 'MISSING_CATEGORY', 'ARCHIVED_CATEGORY'])(
    'rolls back legacy award with %s and preserves readable history',
    async (reason) => {
      const context = await legacyAuction(reason === 'MISSING_CATEGORY' ? null : f.category);
      const bid = await legacyBid(context.auction.id, reason === 'MISSING_ASSET' ? null : f.asset);
      if (reason === 'ARCHIVED_CATEGORY')
        await prisma.category.update({ where: { id: f.category }, data: { status: 'ARCHIVED' } });
      await expect(auctions.selectWinner(context.auction.id, auth(f.buyer), bid.id)).rejects.toMatchObject({
        statusCode: 409
      });
      await expectUncommitted(context, bid);
      expect((await requests.getById(context.request.id, auth(f.buyer))).id).toBe(context.request.id);
    }
  );

  it.each(['ACTIVE', 'INVENTORY'])(
    'accepts a %s resource without public calendar and reserves the offered interval exactly once',
    async (status) => {
      await prisma.asset.update({ where: { id: f.asset }, data: { status } });
      const context = await legacyAuction();
      const bid = await bids.create(auth(f.seller, 'VENDOR'), actor(f.seller, 'VENDOR'), {
        auctionId: context.auction.id,
        assetId: f.asset,
        amount: 400000
      });
      expect(await prisma.assetAvailability.count({ where: { assetId: f.asset } })).toBe(0);
      const selected = await auctions.selectWinner(context.auction.id, auth(f.buyer), bid.id);
      expect(selected.order.status).toBe('PENDING_PAYMENT');
      const order = await prisma.order.findUniqueOrThrow({ where: { id: selected.order.id } });
      expect(order.assetId).toBe(f.asset);
      expect(order.availabilityId).toBeTruthy();
      expect(
        await prisma.assetAvailability.findUniqueOrThrow({ where: { id: order.availabilityId } })
      ).toMatchObject({ status: 'RESERVED', startAt, endAt });
      await expect(auctions.selectWinner(context.auction.id, auth(f.buyer), bid.id)).rejects.toMatchObject({
        statusCode: 409
      });
      expect(await prisma.order.count({ where: { auctionId: context.auction.id } })).toBe(1);
      expect((await prisma.asset.findUniqueOrThrow({ where: { id: f.asset } })).status).toBe(status);
    }
  );

  it('does not open a public slot the Seller never published when such an award is cancelled', async () => {
    await prisma.asset.update({ where: { id: f.asset }, data: { status: 'ACTIVE' } });
    await prisma.assetAvailability.deleteMany({ where: { assetId: f.asset, status: { not: 'RESERVED' } } });
    const before = await prisma.assetAvailability.count({
      where: { assetId: f.asset, status: 'AVAILABLE' }
    });
    const context = await legacyAuction();
    const bid = await bids.create(auth(f.seller, 'VENDOR'), actor(f.seller, 'VENDOR'), {
      auctionId: context.auction.id,
      assetId: f.asset,
      amount: 400000,
      offeredStartAt: new Date('2099-11-20T02:00:00Z'),
      offeredEndAt: new Date('2099-11-20T05:00:00Z')
    });
    const selected = await auctions.selectWinner(context.auction.id, auth(f.buyer), bid.id);
    await require('../src/modules/orders/order.service').cancel(selected.order.id, auth(f.buyer));
    // The offer was for this Buyer's request only; releasing it must not create bookable supply.
    expect(await prisma.assetAvailability.count({ where: { assetId: f.asset, status: 'AVAILABLE' } })).toBe(
      before
    );
  });

  it('rechecks category state after waiting for a concurrent archive before award side effects', async () => {
    const context = await legacyAuction();
    const bid = await legacyBid(context.auction.id, f.asset);
    let acquired;
    let release;
    const ready = new Promise((resolve) => {
      acquired = resolve;
    });
    const unlocked = new Promise((resolve) => {
      release = resolve;
    });
    const archive = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM categories WHERE id = CAST(${f.category} AS uuid) FOR UPDATE`;
      acquired();
      await unlocked;
      await tx.category.update({ where: { id: f.category }, data: { status: 'ARCHIVED' } });
    });
    await ready;
    const result = auctions.selectWinner(context.auction.id, auth(f.buyer), bid.id).then(
      (value) => ({ value }),
      (error) => ({ error })
    );
    try {
      await waitForBlockedTableQuery(prisma, 'categories');
    } finally {
      release();
    }
    await archive;
    expect((await result).error).toMatchObject({ statusCode: 409 });
    await expectUncommitted(context, bid);
  });

  it('revalidates the locked resource category when a concurrent edit changes it before award', async () => {
    const context = await legacyAuction();
    const bid = await legacyBid(context.auction.id, f.asset);
    let acquired;
    let release;
    const ready = new Promise((resolve) => {
      acquired = resolve;
    });
    const unlocked = new Promise((resolve) => {
      release = resolve;
    });
    const edit = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM assets WHERE id = CAST(${f.asset} AS uuid) FOR UPDATE`;
      acquired();
      await unlocked;
      await tx.asset.update({ where: { id: f.asset }, data: { categoryId: f.otherCategory } });
    });
    await ready;
    const result = auctions.selectWinner(context.auction.id, auth(f.buyer), bid.id).then(
      (value) => ({ value }),
      (error) => ({ error })
    );
    try {
      await waitForBlockedTableQuery(prisma, 'assets');
    } finally {
      release();
    }
    await edit;
    expect((await result).error).toMatchObject({ statusCode: 409 });
    expect((await prisma.asset.findUniqueOrThrow({ where: { id: f.asset } })).categoryId).toBe(
      f.otherCategory
    );
    await expectUncommitted(context, bid);
  });
});
