const { randomUUID } = require('node:crypto');

jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest
    .fn()
    .mockResolvedValue({ sellerKybRequired: true, buyerKycRequired: false, defaultCurrency: 'IDR' })
}));

const prisma = require('../src/config/prisma');
const { assignFixtureRoles } = require('./support/fixture-roles');
const bidService = require('../src/modules/bids/bid.service');
const auctionService = require('../src/modules/auctions/auction.service');
const fixtures = [];
const startAt = new Date('2099-10-20T02:00:00Z');
const endAt = new Date('2099-10-20T10:00:00Z');

async function fixture() {
  const f = {
    buyerId: randomUUID(),
    sellerIds: [randomUUID(), randomUUID()],
    categoryId: randomUUID(),
    typeId: randomUUID(),
    attributeId: randomUUID(),
    assetIds: [randomUUID(), randomUUID()],
    requestIds: [randomUUID()],
    auctionIds: [randomUUID()]
  };
  fixtures.push(f);
  await prisma.user.createMany({
    data: [f.buyerId, ...f.sellerIds].map((id) => ({
      id,
      name: 'Reverse Offer Integration',
      email: `${id}@example.test`,
      passwordHash: 'integration-test-only',
      verificationStatus: 'VERIFIED',
      status: 'ACTIVE'
    }))
  });
  await assignFixtureRoles(prisma, [[f.buyerId, 'BUYER'], ...f.sellerIds.map((id) => [id, 'VENDOR'])]);
  await prisma.category.create({
    data: {
      id: f.categoryId,
      name: 'Generic proposal integration',
      slug: `proposal-${f.categoryId}`,
      durationUnit: 'hour',
      status: 'ACTIVE'
    }
  });
  await prisma.attributeType.create({
    data: { id: f.typeId, code: `TEST_${f.typeId}`, name: 'Test quantity', valueType: 'NUMBER' }
  });
  await prisma.categoryAttribute.create({
    data: { id: f.attributeId, categoryId: f.categoryId, attributeTypeId: f.typeId, label: 'Capacity' }
  });
  for (const [index, id] of f.assetIds.entries()) {
    await prisma.asset.create({
      data: {
        id,
        ownerId: f.sellerIds[index],
        categoryId: f.categoryId,
        name: 'Alternative resource',
        assetType: 'OTHER',
        status: 'ACTIVE',
        baseLocation: 'Jakarta',
        metadata: { rentalPricing: { unitPriceAmount: 150000 } },
        attributeValues: { create: { categoryAttributeId: f.attributeId, value: 5, normalizedNumber: 5 } }
      }
    });
  }
  await addAuction(f, f.requestIds[0], f.auctionIds[0]);
  return f;
}

async function addAuction(f, requestId, auctionId) {
  await prisma.serviceRequest.create({
    data: {
      id: requestId,
      buyerId: f.buyerId,
      categoryId: f.categoryId,
      requestType: 'OTHER',
      title: 'Need capacity 50',
      startAt,
      endAt,
      maxBudget: 500000,
      status: 'ON_AUCTION',
      requestedAttributeValues: {
        create: { categoryAttributeId: f.attributeId, value: 50, normalizedNumber: 50 }
      }
    }
  });
  await prisma.auction.create({
    data: {
      id: auctionId,
      creatorId: f.buyerId,
      serviceRequestId: requestId,
      title: 'Reverse integration',
      auctionType: 'REVERSE',
      status: 'OPEN',
      startAt: new Date(Date.now() - 60000),
      endAt: new Date(Date.now() + 3600000),
      startingPrice: 500000
    }
  });
}

function auth(userId, role) {
  return { userId, roles: [role] };
}
async function bid(f, index = 0, extra = {}) {
  const userId = f.sellerIds[index];
  return bidService.create(
    auth(userId, 'VENDOR'),
    { id: userId, roles: ['VENDOR'], verificationStatus: 'VERIFIED' },
    {
      auctionId: f.auctionIds[0],
      assetId: f.assetIds[index],
      amount: 400000,
      notes: 'Alternative resource has capacity 5, not the requested capacity 50.',
      ...extra
    }
  );
}

describe('PostgreSQL category relevant reverse proposals', () => {
  afterAll(async () => {
    for (const f of fixtures) {
      await prisma.notification.deleteMany({ where: { userId: { in: [f.buyerId, ...f.sellerIds] } } });
      await prisma.orderTimelineEvent.deleteMany({ where: { order: { auctionId: { in: f.auctionIds } } } });
      await prisma.order.deleteMany({ where: { auctionId: { in: f.auctionIds } } });
      await prisma.bid.deleteMany({ where: { auctionId: { in: f.auctionIds } } });
      await prisma.auction.deleteMany({ where: { id: { in: f.auctionIds } } });
      await prisma.serviceRequest.deleteMany({ where: { id: { in: f.requestIds } } });
      await prisma.asset.deleteMany({ where: { id: { in: f.assetIds } } });
      await prisma.category.deleteMany({ where: { id: f.categoryId } });
      await prisma.attributeType.deleteMany({ where: { id: f.typeId } });
      await prisma.user.deleteMany({ where: { id: { in: [f.buyerId, ...f.sellerIds] } } });
    }
    await prisma.$disconnect();
  });

  it('accepts two bids without public calendars, sorts by price, and locks the chosen alternative time', async () => {
    const f = await fixture();
    const lower = await bid(f);
    const offeredStartAt = new Date('2099-10-21T02:15:00Z');
    const offeredEndAt = new Date('2099-10-21T10:30:00Z');
    const higher = await bid(f, 1, { amount: 450000, offeredStartAt, offeredEndAt });
    expect(await prisma.assetAvailability.count({ where: { assetId: { in: f.assetIds } } })).toBe(0);
    const bids = await bidService.list({ auctionId: f.auctionIds[0] }, auth(f.buyerId, 'BUYER'));
    expect(bids.items.map((item) => item.id)).toEqual([lower.id, higher.id]);
    const result = await auctionService.selectWinner(f.auctionIds[0], auth(f.buyerId, 'BUYER'), higher.id);
    expect(result.order).toMatchObject({
      vendorId: f.sellerIds[1],
      amount: 450000,
      status: 'PENDING_PAYMENT'
    });
    const order = await prisma.order.findUnique({ where: { auctionId: f.auctionIds[0] } });
    expect(order).toMatchObject({ bookingStartAt: offeredStartAt, bookingEndAt: offeredEndAt });
    expect(order.specificationSnapshot.offer.attributes[0]).toMatchObject({
      requested: 50,
      offered: 5,
      needsReview: true
    });
    const reserved = await prisma.assetAvailability.findUnique({ where: { id: order.availabilityId } });
    expect(reserved).toMatchObject({ status: 'RESERVED', startAt: offeredStartAt, endAt: offeredEndAt });
    expect(Number(reserved.priceAmount)).toBe(150000);
    expect((await prisma.serviceRequest.findUnique({ where: { id: f.requestIds[0] } })).startAt).toEqual(
      startAt
    );
    expect((await prisma.bid.findUnique({ where: { id: lower.id } })).status).toBe('REJECTED');
  });

  it.each(['RESERVED', 'BLOCKED'])(
    'rolls back award if a %s period appears after the bid',
    async (status) => {
      const f = await fixture();
      const offer = await bid(f);
      await prisma.assetAvailability.create({ data: { assetId: f.assetIds[0], status, startAt, endAt } });
      await expect(
        auctionService.selectWinner(f.auctionIds[0], auth(f.buyerId, 'BUYER'), offer.id)
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(await prisma.order.count({ where: { auctionId: f.auctionIds[0] } })).toBe(0);
      expect((await prisma.bid.findUnique({ where: { id: offer.id } })).status).toBe('ACTIVE');
      expect((await prisma.auction.findUnique({ where: { id: f.auctionIds[0] } })).status).toBe('OPEN');
    }
  );

  it('prevents two auctions reserving the same previously unpublished resource concurrently', async () => {
    const f = await fixture();
    const first = await bid(f);
    const requestId = randomUUID();
    const auctionId = randomUUID();
    f.requestIds.push(requestId);
    f.auctionIds.push(auctionId);
    await addAuction(f, requestId, auctionId);
    const second = await bid(f, 0, { auctionId });
    const results = await Promise.allSettled([
      auctionService.selectWinner(f.auctionIds[0], auth(f.buyerId, 'BUYER'), first.id),
      auctionService.selectWinner(auctionId, auth(f.buyerId, 'BUYER'), second.id)
    ]);
    expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((item) => item.status === 'rejected')).toHaveLength(1);
    expect(
      await prisma.assetAvailability.count({ where: { assetId: f.assetIds[0], status: 'RESERVED' } })
    ).toBe(1);
    expect(await prisma.order.count({ where: { auctionId: { in: f.auctionIds } } })).toBe(1);
  });
});
