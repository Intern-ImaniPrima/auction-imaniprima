const { randomUUID } = require('node:crypto');
const request = require('supertest');
jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn()
}));
const config = require('../src/modules/marketplace-config/marketplace-config.service');
const { assertFixtureDatabase } = require('./support/fixture-roles');
const prisma = require('../src/config/prisma');
const app = require('../src/app');
const { signAccessToken } = require('../src/modules/auth/token.service');
const fixture = {
  buyer: randomUUID(),
  seller: randomUUID(),
  outsider: randomUUID(),
  admin: randomUUID(),
  category: randomUUID(),
  asset: randomUUID(),
  request: randomUUID(),
  auction: randomUUID(),
  bid: randomUUID(),
  order: randomUUID()
};
const tokens = {};
let safe = false;
const policy = { sellerKybRequired: true, defaultCurrency: 'IDR' };
const get = (path, actor = 'buyer') =>
  request(app).get(`/api/v1${path}`).set('Authorization', `Bearer ${tokens[actor]}`);
const detail = () => `/assets/${fixture.asset}`;
const calendar = () => `/assets/${fixture.asset}/availabilities?view=calendar`;

beforeAll(async () => {
  assertFixtureDatabase();
  safe = true;
  for (const [name, role] of [
    ['buyer', 'BUYER'],
    ['seller', 'VENDOR'],
    ['outsider', 'VENDOR'],
    ['admin', 'ADMIN']
  ]) {
    const savedRole = await prisma.role.upsert({ where: { name: role }, create: { name: role }, update: {} });
    await prisma.user.create({
      data: {
        id: fixture[name],
        name: `Privacy fixture ${name}`,
        email: `${fixture[name]}@example.test`,
        passwordHash: 'integration-only-not-login',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        roles: { create: { roleId: savedRole.id } },
        ...(name === 'admin' ? { mfa: { create: { enabledAt: new Date('2026-01-01') } } } : {})
      }
    });
    const session = await prisma.refreshToken.create({
      data: {
        userId: fixture[name],
        tokenHash: randomUUID(),
        expiresAt: new Date(Date.now() + 86400000),
        mfaVerifiedAt: new Date()
      }
    });
    tokens[name] = signAccessToken({ id: fixture[name] }, session.id);
  }
  await prisma.category.create({
    data: {
      id: fixture.category,
      name: 'Privacy test category',
      slug: `privacy-${fixture.category}`,
      status: 'ACTIVE',
      durationUnit: 'hour'
    }
  });
  await prisma.asset.create({
    data: {
      id: fixture.asset,
      categoryId: fixture.category,
      ownerId: fixture.seller,
      name: 'Privacy test resource',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: `Privacy-${fixture.asset}`,
      reviewerId: fixture.admin,
      reviewNote: 'Internal moderation discussion',
      reviewedAt: new Date(),
      metadata: { rentalPricing: { unitPriceAmount: 100000 } }
    }
  });
  const slot = await prisma.assetAvailability.create({
    data: {
      assetId: fixture.asset,
      startAt: new Date('2099-01-01'),
      endAt: new Date('2099-01-02'),
      status: 'AVAILABLE',
      priceAmount: 100000
    }
  });
  await prisma.serviceRequest.create({
    data: {
      id: fixture.request,
      buyerId: fixture.buyer,
      categoryId: fixture.category,
      title: 'Public request privacy fixture',
      requestType: 'OTHER',
      status: 'ON_AUCTION',
      startAt: new Date('2099-01-01'),
      endAt: new Date('2099-01-02'),
      maxBudget: 1000000
    }
  });
  await prisma.auction.create({
    data: {
      id: fixture.auction,
      creatorId: fixture.buyer,
      serviceRequestId: fixture.request,
      title: 'Privacy fixture reverse auction',
      auctionType: 'REVERSE',
      status: 'CLOSED',
      startAt: new Date('2026-01-01'),
      endAt: new Date('2026-01-02'),
      startingPrice: 1000000
    }
  });
  await prisma.bid.create({
    data: {
      id: fixture.bid,
      auctionId: fixture.auction,
      bidderId: fixture.seller,
      assetId: fixture.asset,
      amount: 900000,
      status: 'WINNING'
    }
  });
  await prisma.order.create({
    data: {
      id: fixture.order,
      orderType: 'REVERSE_AUCTION',
      auctionId: fixture.auction,
      winningBidId: fixture.bid,
      buyerId: fixture.buyer,
      vendorId: fixture.seller,
      assetId: fixture.asset,
      availabilityId: slot.id,
      serviceRequestId: fixture.request,
      bookingStartAt: new Date('2099-01-01'),
      bookingEndAt: new Date('2099-01-02'),
      unitPriceAmount: 900000,
      durationUnit: 'auction',
      billableUnits: 1,
      amount: 900000,
      specificationSnapshot: {}
    }
  });
}, 30000);

beforeEach(() => config.ensureConfig.mockResolvedValue(policy));

afterAll(async () => {
  if (safe) {
    await prisma.order.deleteMany({ where: { id: fixture.order } });
    await prisma.bid.deleteMany({ where: { id: fixture.bid } });
    await prisma.auction.deleteMany({ where: { id: fixture.auction } });
    await prisma.serviceRequest.deleteMany({ where: { id: fixture.request } });
    await prisma.assetAvailability.deleteMany({ where: { assetId: fixture.asset } });
    await prisma.asset.deleteMany({ where: { id: fixture.asset } });
    await prisma.user.deleteMany({
      where: { id: { in: ['buyer', 'seller', 'outsider', 'admin'].map((name) => fixture[name]) } }
    });
  }
  await prisma.$disconnect();
});

describe('public listing authorization and projection through real HTTP middleware', () => {
  it.each(['buyer', 'outsider'])(
    'does not reveal review/contact data to %s on detail or lists',
    async (actor) => {
      const response = await get(detail(), actor).expect(200);
      expect(response.body.data).toMatchObject({
        reviewer: null,
        reviewerId: null,
        reviewNote: null,
        reviewedAt: null,
        owner: { email: null }
      });
      const list = await get(`/assets?categoryId=${fixture.category}`, actor).expect(200);
      expect(list.body.data.items[0]).toMatchObject({
        reviewNote: null,
        reviewer: null,
        owner: { email: null }
      });
    }
  );
  it.each(['seller', 'admin'])('retains authorized review data for %s', async (actor) => {
    const response = await get(detail(), actor).expect(200);
    expect(response.body.data.reviewNote).toBe('Internal moderation discussion');
    expect(response.body.data.owner.email).toBe(`${fixture.seller}@example.test`);
  });
  it('keeps public catalog and available-slot contacts private while retaining usable discovery fields', async () => {
    const catalog = await get(`/rentals/catalog?categoryId=${fixture.category}`).expect(200);
    expect(catalog.body.data.items[0].asset).toMatchObject({
      id: fixture.asset,
      reviewNote: null,
      reviewer: null,
      owner: { email: null }
    });
    expect(catalog.body.data.items[0].slots[0].priceAmount).toBe(100000);
    const slots = await get(`/rentals/available-slots?location=Privacy-${fixture.asset}`).expect(200);
    expect(slots.body.data.items[0].asset.owner.email).toBeNull();
  });
  const states = [
    ['seller suspended', 'user', { status: 'SUSPENDED' }],
    ['seller deleted', 'user', { status: 'DELETED' }],
    ['seller unverified under KYB', 'user', { verificationStatus: 'UNVERIFIED' }],
    ['category archived', 'category', { status: 'ARCHIVED' }],
    ['listing inactive', 'asset', { status: 'INACTIVE' }],
    ['internal inventory', 'asset', { status: 'INVENTORY' }],
    ['listing pending approval', 'asset', { status: 'PENDING_APPROVAL' }]
  ];
  it.each(states)('cannot bypass catalog visibility using an ID: %s', async (_label, model, data) => {
    const id = model === 'user' ? fixture.seller : fixture[model];
    try {
      await prisma[model].update({ where: { id }, data });
      await get(detail()).expect(404);
      await get(calendar()).expect(404);
      const catalog = await get(`/rentals/catalog?categoryId=${fixture.category}`).expect(200);
      expect(catalog.body.data.items).toEqual([]);
      await get(detail(), 'admin').expect(200);
      await get(calendar(), 'admin').expect(200);
    } finally {
      await prisma[model].update({
        where: { id },
        data: model === 'user' ? { status: 'ACTIVE', verificationStatus: 'VERIFIED' } : { status: 'ACTIVE' }
      });
    }
  });
  it('respects KYB-off instead of silently making verification mandatory', async () => {
    await prisma.user.update({ where: { id: fixture.seller }, data: { verificationStatus: 'UNVERIFIED' } });
    config.ensureConfig.mockResolvedValue({ ...policy, sellerKybRequired: false });
    try {
      await get(detail()).expect(200);
      await get(calendar()).expect(200);
    } finally {
      await prisma.user.update({ where: { id: fixture.seller }, data: { verificationStatus: 'VERIFIED' } });
    }
  });
  it('lets an owner inspect internal inventory and its calendar without making it public', async () => {
    await prisma.asset.update({ where: { id: fixture.asset }, data: { status: 'INVENTORY' } });
    try {
      await get(detail(), 'seller').expect(200);
      await get(calendar(), 'seller').expect(200);
    } finally {
      await prisma.asset.update({ where: { id: fixture.asset }, data: { status: 'ACTIVE' } });
    }
  });
});

describe('reverse public data minimization', () => {
  it('does not reveal the buyer email or a private winning order to an unrelated seller', async () => {
    const response = await get(`/auctions/${fixture.auction}`, 'outsider').expect(200);
    expect(response.body.data.creator.email).toBeNull();
    expect(response.body.data.serviceRequest.buyer.email).toBeNull();
    expect(response.body.data.order).toBeNull();
    const publicList = await get('/auctions', 'outsider').expect(200);
    const auction = publicList.body.data.items.find((row) => row.id === fixture.auction);
    expect(auction).toMatchObject({
      order: null,
      creator: { email: null },
      serviceRequest: { buyer: { email: null } }
    });
  });
  it.each(['buyer', 'seller', 'admin'])('retains the assigned order link for %s', async (actor) => {
    const response = await get(`/auctions/${fixture.auction}`, actor).expect(200);
    expect(response.body.data.order.id).toBe(fixture.order);
  });
  it('hides buyer email from request discovery without hiding it from self/admin', async () => {
    const response = await get(`/service-requests/${fixture.request}`, 'outsider').expect(200);
    expect(response.body.data.buyer.email).toBeNull();
    for (const actor of ['buyer', 'admin']) {
      const own = await get(`/service-requests/${fixture.request}`, actor).expect(200);
      expect(own.body.data.buyer.email).toBe(`${fixture.buyer}@example.test`);
    }
  });
});
