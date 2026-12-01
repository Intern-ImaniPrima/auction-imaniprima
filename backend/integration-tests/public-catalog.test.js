const { randomUUID } = require('node:crypto');
const request = require('supertest');
jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({ sellerKybRequired: true, defaultCurrency: 'IDR' })
}));
const prisma = require('../src/config/prisma');
const app = require('../src/app');
const { assertFixtureDatabase } = require('./support/fixture-roles');
const sellers = [randomUUID(), randomUUID(), randomUUID()];
const categories = [randomUUID(), randomUUID()];
const key = 'public-discovery-' + randomUUID();
let activeId;
const reverseIds = [];
const requestIds = [];
beforeAll(async () => {
  assertFixtureDatabase();
  await prisma.user.createMany({
    data: sellers.map((id, i) => ({
      id,
      name: 'Public catalogue fixture',
      email: `${id}@example.test`,
      passwordHash: 'fixture-only',
      status: i === 2 ? 'SUSPENDED' : 'ACTIVE',
      verificationStatus: i === 1 ? 'UNVERIFIED' : 'VERIFIED'
    }))
  });
  await prisma.category.createMany({
    data: categories.map((id, i) => ({
      id,
      name: `Public category ${id}`,
      slug: id,
      durationUnit: 'hour',
      status: i ? 'ARCHIVED' : 'ACTIVE'
    }))
  });
  for (const [index, status] of ['ACTIVE', 'DRAFT', 'INVENTORY', 'ACTIVE', 'ACTIVE', 'ACTIVE'].entries()) {
    const asset = await prisma.asset.create({
      data: {
        name: key + ' ' + index,
        assetType: 'OTHER',
        status,
        ownerId: sellers[index === 4 ? 1 : index === 5 ? 2 : 0],
        categoryId: categories[index === 3 ? 1 : 0],
        baseLocation: 'PRIVATE STREET',
        metadata: {
          address: {
            provinceCode: '31',
            province: 'DKI Jakarta',
            regencyCode: '31.71',
            regency: 'Jakarta Pusat',
            districtCode: '31.71.01',
            street: 'PRIVATE STREET'
          },
          secret: 'PRIVATE TOKEN'
        },
        locationLatitude: -6.1754024,
        locationLongitude: 106.8271692
      }
    });
    if (index === 0) activeId = asset.id;
    await prisma.assetAvailability.create({
      data: {
        assetId: asset.id,
        status: 'AVAILABLE',
        startAt: new Date('2099-01-01T00:00:00Z'),
        endAt: new Date('2099-12-31T00:00:00Z'),
        priceAmount: 100000,
        currency: 'IDR',
        notes: 'PRIVATE NOTE'
      }
    });
  }
  for (const scenario of ['live', 'draft', 'expired', 'unpublished', 'cancelled', 'suspended']) {
    const requestRow = await prisma.serviceRequest.create({
      data: {
        buyerId: sellers[0],
        categoryId: categories[0],
        requestType: 'OTHER',
        title: key + scenario,
        description: 'Published need',
        startAt: new Date('2099-01-01T02:00:00Z'),
        endAt: new Date('2099-01-01T10:00:00Z'),
        status: 'ON_AUCTION',
        quantity: 6,
        maxBudget: 8000000,
        currency: 'IDR',
        originLocation: 'PRIVATE STREET',
        metadata: { address: { regency: 'Jakarta', street: 'PRIVATE STREET' }, secret: 'PRIVATE TOKEN' }
      }
    });
    requestIds.push(requestRow.id);
    const row = await prisma.auction.create({
      data: {
        creatorId: sellers[scenario === 'suspended' ? 2 : 0],
        serviceRequestId: requestRow.id,
        auctionType: 'REVERSE',
        title: key + scenario,
        startingPrice: 8000000,
        currency: 'IDR',
        startAt: new Date('2020-01-01T00:00:00Z'),
        endAt: new Date(scenario === 'expired' ? '2020-02-01T00:00:00Z' : '2098-12-30T00:00:00Z'),
        status: scenario === 'draft' ? 'DRAFT' : scenario === 'cancelled' ? 'CANCELLED' : 'OPEN',
        publishedAt: scenario === 'unpublished' ? null : new Date('2020-01-01T00:00:00Z')
      }
    });
    reverseIds.push(row.id);
  }
});
afterAll(async () => {
  await prisma.auction.deleteMany({ where: { id: { in: reverseIds } } });
  await prisma.serviceRequest.deleteMany({ where: { id: { in: requestIds } } });
  await prisma.assetAvailability.deleteMany({ where: { asset: { ownerId: { in: sellers } } } });
  await prisma.asset.deleteMany({ where: { ownerId: { in: sellers } } });
  await prisma.category.deleteMany({ where: { id: { in: categories } } });
  await prisma.user.deleteMany({ where: { id: { in: sellers } } });
  await prisma.$disconnect();
});

test('anonymous detail and calendar retain eligibility and operating rules without private metadata', async () => {
  const result = await request(app).get('/api/v1/public/listings/' + activeId);
  expect(result.status).toBe(200);
  expect(result.body.data.id).toBe(activeId);
  expect(result.body.data.owner).not.toHaveProperty('email');
  const calendar = await request(app).get(
    `/api/v1/public/listings/${activeId}/availabilities?limit=100&view=calendar`
  );
  expect(calendar.status).toBe(200);
  expect(calendar.body.data.items).toHaveLength(1);
  expect(calendar.body.data.items[0].priceAmount).toBe(100000);
  const hidden = await prisma.asset.findFirst({ where: { name: key + ' 1' } });
  expect((await request(app).get('/api/v1/public/listings/' + hidden.id)).status).toBe(404);
  expect((await request(app).get(`/api/v1/public/listings/${hidden.id}/availabilities`)).status).toBe(404);
  for (const secret of ['PRIVATE STREET', 'PRIVATE TOKEN', 'PRIVATE NOTE']) {
    expect(JSON.stringify(result.body)).not.toContain(secret);
    expect(JSON.stringify(calendar.body)).not.toContain(secret);
  }
});

test('only live published Reverse requests can be browsed; drafts/expired/private data stay hidden', async () => {
  const result = await request(app).get('/api/v1/public/auctions').query({ q: key, limit: 24 });
  expect(result.status).toBe(200);
  expect(result.body.data.items.map((row) => row.id)).toEqual([reverseIds[0]]);
  expect(result.body.data.items[0]).toMatchObject({ quantity: 6, maxBudget: 8000000, area: 'Jakarta' });
  expect(JSON.stringify(result.body)).not.toContain('PRIVATE');
  expect(result.body.data.items[0]).not.toHaveProperty('bids');
  expect(result.body.data.items[0]).not.toHaveProperty('buyerId');
  expect((await request(app).get('/api/v1/public/auctions/' + reverseIds[0])).status).toBe(200);
  for (const id of reverseIds.slice(1))
    expect((await request(app).get('/api/v1/public/auctions/' + id)).status).toBe(404);
});
test('anonymous discovery honours publication/category/KYB/account policy and exposes only coarse data', async () => {
  const result = await request(app).get('/api/v1/public/catalog').query({ q: key, limit: 24 });
  expect(result.status).toBe(200);
  expect(result.body.data.meta.total).toBe(1);
  expect(result.body.data.items.map((i) => i.asset.id)).toEqual([activeId]);
  const asset = result.body.data.items[0].asset;
  expect(asset.baseLocation).toBe('Jakarta Pusat');
  expect(asset.mapPoint).toEqual({ latitude: -6.18, longitude: 106.82 });
  expect(asset.owner).not.toHaveProperty('email');
  const json = JSON.stringify(result.body);
  for (const secret of ['PRIVATE STREET', 'PRIVATE TOKEN', 'PRIVATE NOTE', 'districtCode'])
    expect(json).not.toContain(secret);
  expect((await request(app).get('/api/v1/assets/' + activeId)).status).toBe(401);
  expect((await request(app).post('/api/v1/rentals').send({ availabilityId: activeId })).status).toBe(401);
});
