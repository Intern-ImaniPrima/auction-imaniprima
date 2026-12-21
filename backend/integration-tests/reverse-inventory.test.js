const { randomUUID } = require('node:crypto');

jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({
    sellerKybRequired: true,
    listingApprovalRequired: true,
    buyerKycRequired: false,
    buyerKycThresholdAmount: null,
    defaultCurrency: 'IDR',
    paymentSimulationMode: 'WALLET'
  })
}));

const prisma = require('../src/config/prisma');
const { assignFixtureRoles, assertFixtureDatabase } = require('./support/fixture-roles');
const assetService = require('../src/modules/assets/asset.service');
const availabilityService = require('../src/modules/availabilities/availability.service');
const bidService = require('../src/modules/bids/bid.service');
const auctionService = require('../src/modules/auctions/auction.service');
const paymentService = require('../src/modules/payments/payment.service');
const walletService = require('../src/modules/wallets/wallet.service');
const orderService = require('../src/modules/orders/order.service');
const { createAssetSchema, updateAssetSchema } = require('../src/modules/assets/asset.validation');

const f = { seller: randomUUID(), buyer: randomUUID(), category: randomUUID() };
const assets = [];
const requests = [];
const auctions = [];
const actor = (id, role) => ({ id, roles: [role], verificationStatus: 'VERIFIED' });
const auth = (userId, role) => ({ userId, roles: [role] });
const seller = auth(f.seller, 'VENDOR');
const buyer = auth(f.buyer, 'BUYER');

async function inventory() {
  const payload = createAssetSchema.parse({
    purpose: 'INVENTORY',
    name: 'Internal QA resource',
    description: 'Sumber daya internal sintetis untuk pengujian.',
    categoryId: f.category,
    assetType: 'OTHER',
    baseLocation: 'Jakarta',
    attributeValues: []
  });
  const asset = await assetService.create(seller, actor(f.seller, 'VENDOR'), payload);
  assets.push(asset.id);
  return asset;
}

async function tender() {
  const request = await prisma.serviceRequest.create({
    data: {
      buyerId: f.buyer,
      categoryId: f.category,
      requestType: 'OTHER',
      title: 'Internal inventory tender',
      status: 'ON_AUCTION',
      startAt: new Date('2099-10-20T02:17:00Z'),
      endAt: new Date('2099-10-20T10:30:00Z'),
      maxBudget: 500000
    }
  });
  requests.push(request.id);
  const auction = await prisma.auction.create({
    data: {
      creatorId: f.buyer,
      serviceRequestId: request.id,
      title: request.title,
      auctionType: 'REVERSE',
      status: 'OPEN',
      startAt: new Date(Date.now() - 60000),
      endAt: new Date(Date.now() + 86400000),
      startingPrice: 500000
    }
  });
  auctions.push(auction.id);
  return auction;
}

describe('PostgreSQL internal inventory reverse offers', () => {
  beforeAll(async () => {
    assertFixtureDatabase();
    await prisma.user.createMany({
      data: [f.seller, f.buyer].map((id) => ({
        id,
        name: 'Inventory integration identity',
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
        name: 'Generic internal resource',
        slug: `inventory-${f.category}`,
        durationUnit: 'hour',
        status: 'ACTIVE'
      }
    });
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { userId: { in: [f.buyer, f.seller] } } });
    await prisma.walletTransaction.deleteMany({ where: { userId: f.buyer } });
    await prisma.idempotencyRecord.deleteMany({ where: { userId: f.buyer } });
    await prisma.payment.deleteMany({ where: { payerId: f.buyer } });
    await prisma.orderTimelineEvent.deleteMany({ where: { order: { auctionId: { in: auctions } } } });
    await prisma.order.deleteMany({ where: { auctionId: { in: auctions } } });
    await prisma.bid.deleteMany({ where: { auctionId: { in: auctions } } });
    await prisma.auction.deleteMany({ where: { id: { in: auctions } } });
    await prisma.serviceRequest.deleteMany({ where: { id: { in: requests } } });
    await prisma.asset.deleteMany({ where: { id: { in: assets } } });
    await prisma.category.deleteMany({ where: { id: f.category } });
    await prisma.wallet.deleteMany({ where: { userId: f.buyer } });
    await prisma.user.deleteMany({ where: { id: { in: [f.seller, f.buyer] } } });
    await prisma.$disconnect();
  });

  it('keeps inventory private and cannot promote via an arbitrary update', async () => {
    const asset = await inventory();
    expect(asset.status).toBe('INVENTORY');
    expect((await assetService.list({ page: 1, limit: 100, categoryId: f.category }, buyer)).items).toEqual(
      []
    );
    await expect(assetService.getById(asset.id, buyer)).rejects.toMatchObject({ statusCode: 404 });
    await expect(availabilityService.list(asset.id, buyer, {})).rejects.toMatchObject({ statusCode: 404 });
    expect(updateAssetSchema.safeParse({ purpose: 'LISTING', status: 'ACTIVE' }).success).toBe(false);
    expect(
      createAssetSchema.safeParse({
        purpose: 'INVENTORY',
        name: 'Missing category',
        assetType: 'OTHER',
        baseLocation: 'Jakarta'
      }).success
    ).toBe(false);
    await expect(
      assetService.create(
        seller,
        { ...actor(f.seller, 'VENDOR'), verificationStatus: 'UNVERIFIED' },
        { purpose: 'INVENTORY', categoryId: f.category }
      )
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it('bids without public supply, awards exactly one concurrent reservation, pays and acknowledges', async () => {
    const asset = await inventory();
    const first = await tender();
    const second = await tender();
    const one = await bidService.create(seller, actor(f.seller, 'VENDOR'), {
      auctionId: first.id,
      assetId: asset.id,
      amount: 400000
    });
    const two = await bidService.create(seller, actor(f.seller, 'VENDOR'), {
      auctionId: second.id,
      assetId: asset.id,
      amount: 450000
    });
    expect(one.offerSnapshot.listingName).toBe(asset.name);
    expect(await prisma.assetAvailability.count({ where: { assetId: asset.id } })).toBe(0);
    const awards = await Promise.allSettled([
      auctionService.selectWinner(first.id, buyer, one.id),
      auctionService.selectWinner(second.id, buyer, two.id)
    ]);
    expect(awards.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(awards.filter((item) => item.status === 'rejected')).toHaveLength(1);
    expect(await prisma.assetAvailability.count({ where: { assetId: asset.id, status: 'RESERVED' } })).toBe(
      1
    );
    const selected = awards.find((item) => item.status === 'fulfilled').value;
    expect(selected.order.status).toBe('PENDING_PAYMENT');
    await walletService.topUp(buyer, { amount: 1000000, currency: 'IDR' }, randomUUID());
    await paymentService.create(
      buyer,
      actor(f.buyer, 'BUYER'),
      { targetType: 'AUCTION_ORDER', targetId: selected.order.id },
      randomUUID()
    );
    const ready = await orderService.acknowledge(selected.order.id, seller, {
      note: 'Resource and operator ready.'
    });
    expect(ready.status).toBe('CONFIRMED');
    expect(ready.sellerAcknowledgedAt).toBeTruthy();
    expect((await prisma.asset.findUnique({ where: { id: asset.id } })).status).toBe('INVENTORY');
  });

  it('checks the alternative interval against blocked periods and operating hours', async () => {
    const asset = await inventory();
    const auction = await tender();
    await prisma.assetAvailability.create({
      data: {
        assetId: asset.id,
        status: 'BLOCKED',
        startAt: new Date('2099-10-20T02:00Z'),
        endAt: new Date('2099-10-20T11:00Z')
      }
    });
    await expect(
      bidService.create(seller, actor(f.seller, 'VENDOR'), {
        auctionId: auction.id,
        assetId: asset.id,
        amount: 400000
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    const offeredStartAt = new Date('2099-10-21T02:17Z');
    const offeredEndAt = new Date('2099-10-21T09:30Z');
    await prisma.assetAvailability.create({
      data: {
        assetId: asset.id,
        status: 'AVAILABLE',
        startAt: new Date('2099-10-21T00:00Z'),
        endAt: new Date('2099-10-22T00:00Z'),
        operatingHours: {
          timeZone: 'Asia/Jakarta',
          daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
          opensAt: '09:00',
          closesAt: '17:00'
        }
      }
    });
    await expect(
      bidService.create(seller, actor(f.seller, 'VENDOR'), {
        auctionId: auction.id,
        assetId: asset.id,
        amount: 400000,
        offeredStartAt: new Date('2099-10-21T01:59Z'),
        offeredEndAt
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    const bid = await bidService.create(seller, actor(f.seller, 'VENDOR'), {
      auctionId: auction.id,
      assetId: asset.id,
      amount: 400000,
      offeredStartAt,
      offeredEndAt
    });
    expect(new Date(bid.offeredStartAt)).toEqual(offeredStartAt);
    const awarded = await auctionService.selectWinner(auction.id, buyer, bid.id);
    const order = await prisma.order.findUnique({ where: { id: awarded.order.id } });
    expect(order.bookingStartAt).toEqual(offeredStartAt);
  });

  it('publishes only through the normal submit/review policy and blocks archived resources', async () => {
    const asset = await inventory();
    const pending = await assetService.submit(asset.id, seller, actor(f.seller, 'VENDOR'));
    expect(pending.status).toBe('PENDING_APPROVAL');
    expect((await assetService.list({ page: 1, limit: 100, categoryId: f.category }, buyer)).items).toEqual(
      []
    );
    const other = await inventory();
    const auction = await tender();
    await prisma.asset.update({ where: { id: other.id }, data: { status: 'ARCHIVED' } });
    await expect(
      bidService.create(seller, actor(f.seller, 'VENDOR'), {
        auctionId: auction.id,
        assetId: other.id,
        amount: 400000
      })
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});
