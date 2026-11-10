const { randomUUID } = require('node:crypto');
const request = require('supertest');
const { assertFixtureDatabase } = require('./support/fixture-roles');
const cases = require('../../quality-fixtures/rental-pricing-cases.json');
jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn()
}));
const config = require('../src/modules/marketplace-config/marketplace-config.service');
const prisma = require('../src/config/prisma');
const app = require('../src/app');
const { signAccessToken } = require('../src/modules/auth/token.service');
const rentals = require('../src/modules/rentals/rental.service');
const payments = require('../src/modules/payments/payment.service');
const wallets = require('../src/modules/wallets/wallet.service');
const bids = require('../src/modules/bids/bid.service');
const auctions = require('../src/modules/auctions/auction.service');
const catalog = require('../src/modules/rentals/rental-catalog.service');
const categories = require('../src/modules/categories/category.service');
const assets = require('../src/modules/assets/asset.service');
const notifications = require('../src/modules/notifications/notification.service');
const { createRentalSchema } = require('../src/modules/rentals/rental.validation');
const { createPaymentSchema } = require('../src/modules/payments/payment.validation');

const base = {
  sellerKybRequired: false,
  buyerKycRequired: false,
  buyerKycThresholdAmount: null,
  defaultCurrency: 'IDR',
  paymentSimulationMode: 'WALLET'
};
const fixtures = [];
let safeDatabase = false;
const auth = (id, role = 'BUYER') => ({ userId: id, roles: [role] });
const user = (id, role = 'BUYER') => ({ id, roles: [role], verificationStatus: 'VERIFIED' });

async function fixture(unit = 'hour', rate = 800000, extra = {}) {
  const f = {
    buyer: randomUUID(),
    seller: randomUUID(),
    admin: randomUUID(),
    asset: randomUUID(),
    category: randomUUID()
  };
  fixtures.push(f);
  for (const [id, role] of [
    [f.buyer, 'BUYER'],
    [f.seller, 'VENDOR'],
    [f.admin, 'ADMIN']
  ]) {
    const record = await prisma.role.upsert({ where: { name: role }, create: { name: role }, update: {} });
    await prisma.user.create({
      data: {
        id,
        name: 'Pricing matrix synthetic identity',
        email: `${id}@example.test`,
        passwordHash: 'integration-only-not-login',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        roles: { create: { roleId: record.id } }
      }
    });
  }
  await prisma.category.create({
    data: {
      id: f.category,
      name: 'Generic pricing fixture',
      slug: `pricing-${f.category}`,
      status: 'ACTIVE',
      durationUnit: unit.trim().toLowerCase()
    }
  });
  await prisma.asset.create({
    data: {
      id: f.asset,
      ownerId: f.seller,
      categoryId: f.category,
      name: 'Pricing matrix resource',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Jakarta',
      metadata: { rentalPricing: { unitPriceAmount: rate, currency: 'IDR' } }
    }
  });
  f.slot = await prisma.assetAvailability.create({
    data: {
      assetId: f.asset,
      startAt: new Date('2090-01-01'),
      endAt: new Date('2101-01-01'),
      status: 'AVAILABLE',
      priceAmount: rate,
      currency: 'IDR',
      ...extra
    }
  });
  return f;
}

async function book(f, startAt = new Date('2099-10-20T02:00Z'), endAt = new Date('2099-10-20T05:00Z')) {
  return rentals.create(auth(f.buyer), user(f.buyer), { availabilityId: f.slot.id, startAt, endAt });
}

async function createReverseOffer(f, { startAt, endAt, amount }) {
  const request = await prisma.serviceRequest.create({
    data: {
      buyerId: f.buyer,
      categoryId: f.category,
      title: 'Fixed quote monetary test',
      requestType: 'OTHER',
      status: 'ON_AUCTION',
      startAt,
      endAt,
      maxBudget: 9000000
    }
  });
  const auction = await prisma.auction.create({
    data: {
      creatorId: f.buyer,
      serviceRequestId: request.id,
      title: request.title,
      auctionType: 'REVERSE',
      status: 'OPEN',
      startAt: new Date(Date.now() - 60000),
      endAt: new Date(Date.now() + 86400000),
      startingPrice: 9000000
    }
  });
  const bid = await bids.create(auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
    auctionId: auction.id,
    assetId: f.asset,
    amount,
    currency: 'IDR'
  });
  return { request, auction, bid };
}

async function assertCharge(f, targetType, order, expected, basis, units) {
  await wallets.topUp(auth(f.buyer), { amount: expected, currency: 'IDR' }, randomUUID());
  const payload = createPaymentSchema.parse({
    targetType,
    targetId: order.id,
    amount: 1,
    unitPriceAmount: 1,
    billableUnits: 1
  });
  const key = randomUUID();
  const { data: payment } = await payments.create(auth(f.buyer), user(f.buyer), payload, key);
  expect(payment.amount).toBe(expected);
  const { data: replay } = await payments.create(auth(f.buyer), user(f.buyer), payload, key);
  expect(replay.id).toBe(payment.id);
  const receipt = await payments.getReceipt(targetType, order.id, auth(f.buyer));
  expect(receipt.payment.amount).toBe(expected);
  expect(receipt.transaction.pricing).toMatchObject({
    basis,
    totalAmount: expected,
    billableUnits: units,
    bookingStartAt: new Date(order.bookingStartAt).toISOString(),
    bookingEndAt: new Date(order.bookingEndAt).toISOString()
  });
  const ledger = await prisma.walletTransaction.findMany({ where: { userId: f.buyer, type: 'PAYMENT' } });
  expect(ledger).toHaveLength(1);
  expect(Number(ledger[0].amount)).toBe(expected);
  expect(Number(ledger[0].balanceBefore)).toBe(expected);
  expect(Number(ledger[0].balanceAfter)).toBe(0);
  expect(Number((await prisma.wallet.findUniqueOrThrow({ where: { userId: f.buyer } })).balance)).toBe(0);
  return receipt;
}

describe('PostgreSQL monetary lifecycle acceptance matrix', () => {
  beforeAll(() => {
    assertFixtureDatabase();
    safeDatabase = true;
  });
  beforeEach(() => config.ensureConfig.mockResolvedValue(base));
  it.each(['SUSPENDED', 'DELETED'])(
    'rejects a %s Seller before reserving supply and hides it from discovery',
    async (status) => {
      const f = await fixture();
      await prisma.user.update({ where: { id: f.seller }, data: { status } });
      await expect(book(f)).rejects.toMatchObject({ statusCode: 409 });
      expect(await prisma.rentalOrder.count({ where: { assetId: f.asset } })).toBe(0);
      expect((await prisma.assetAvailability.findUniqueOrThrow({ where: { id: f.slot.id } })).status).toBe(
        'AVAILABLE'
      );
      expect((await catalog.list(auth(f.buyer), { categoryId: f.category })).meta.total).toBe(0);
      expect((await assets.list({ categoryId: f.category }, auth(f.buyer))).meta.total).toBe(0);
    }
  );
  it('rechecks fresh KYB before committing a booking', async () => {
    const f = await fixture();
    config.ensureConfig.mockResolvedValue({ ...base, sellerKybRequired: true });
    await prisma.user.update({ where: { id: f.seller }, data: { verificationStatus: 'UNVERIFIED' } });
    await expect(book(f)).rejects.toMatchObject({ statusCode: 403 });
    expect(await prisma.rentalOrder.count({ where: { assetId: f.asset } })).toBe(0);
    expect((await catalog.list(auth(f.buyer), { categoryId: f.category })).meta.total).toBe(0);
  });
  it('blocks an archived category for new discovery and booking without deleting supply', async () => {
    const f = await fixture();
    await categories.archive(f.category, auth(f.admin, 'ADMIN'));
    await expect(book(f)).rejects.toMatchObject({ statusCode: 409 });
    expect((await catalog.list(auth(f.buyer), { categoryId: f.category })).meta.total).toBe(0);
    expect((await prisma.assetAvailability.findUniqueOrThrow({ where: { id: f.slot.id } })).status).toBe(
      'AVAILABLE'
    );
  });
  it('rejects reinterpreting a published hourly rate as daily pricing', async () => {
    const f = await fixture();
    await expect(
      categories.update(f.category, auth(f.admin, 'ADMIN'), { durationUnit: 'day' })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect((await prisma.category.findUniqueOrThrow({ where: { id: f.category } })).durationUnit).toBe(
      'hour'
    );
    expect((await book(f)).priceAmount).toBe(2400000);
  });
  it.each([
    { name: 'Nama kategori diperbarui' },
    { description: 'Keterangan kategori diperbarui' },
    { trackingEnabled: true }
  ])('preserves hourly booking, payment and receipt after category PATCH %j', async (patch) => {
    const f = await fixture('hour', 100000);
    await prisma.userMfa.create({ data: { userId: f.admin, enabledAt: new Date() } });
    const session = await prisma.refreshToken.create({
      data: {
        userId: f.admin,
        tokenHash: randomUUID(),
        expiresAt: new Date(Date.now() + 86400000),
        mfaVerifiedAt: new Date()
      }
    });
    const response = await request(app)
      .patch(`/api/v1/categories/${f.category}`)
      .set('Authorization', `Bearer ${signAccessToken({ id: f.admin }, session.id)}`)
      .send(patch)
      .expect(200);
    expect(response.body.data.durationUnit).toBe('hour');
    expect((await prisma.category.findUniqueOrThrow({ where: { id: f.category } })).durationUnit).toBe(
      'hour'
    );
    const order = await book(f);
    expect(order).toMatchObject({ durationUnit: 'hour', billableUnits: 3, priceAmount: 300000 });
    const receipt = await assertCharge(f, 'RENTAL_ORDER', order, 300000, 'DURATION_RATE', 3);
    expect(receipt.transaction.pricing).toMatchObject({ durationUnit: 'hour', unitPriceAmount: 100000 });
  });
  it.each(['SELLER_SUSPENDED', 'BUYER_KYC_CHANGED'])(
    'rejects %s at payment with no debit, ledger or payment',
    async (change) => {
      const f = await fixture();
      const order = await book(f);
      await wallets.topUp(auth(f.buyer), { amount: 2400000, currency: 'IDR' }, randomUUID());
      if (change === 'SELLER_SUSPENDED')
        await prisma.user.update({ where: { id: f.seller }, data: { status: 'SUSPENDED' } });
      else {
        config.ensureConfig.mockResolvedValue({ ...base, buyerKycThresholdAmount: 2400000 });
        await prisma.user.update({ where: { id: f.buyer }, data: { verificationStatus: 'UNVERIFIED' } });
      }
      await expect(
        payments.create(
          auth(f.buyer),
          user(f.buyer),
          { targetType: 'RENTAL_ORDER', targetId: order.id },
          randomUUID()
        )
      ).rejects.toMatchObject({ statusCode: change === 'SELLER_SUSPENDED' ? 409 : 403 });
      expect(await prisma.payment.count({ where: { rentalOrderId: order.id } })).toBe(0);
      expect(await prisma.walletTransaction.count({ where: { userId: f.buyer, type: 'PAYMENT' } })).toBe(0);
      expect(Number((await prisma.wallet.findUniqueOrThrow({ where: { userId: f.buyer } })).balance)).toBe(
        2400000
      );
      expect((await prisma.rentalOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
        'PENDING_PAYMENT'
      );
    }
  );
  it('restores the full cancelled supply and allows only one new overlapping commitment', async () => {
    const f = await fixture();
    const old = await book(f);
    await rentals.cancel(old.id, auth(f.buyer));
    const windows = await prisma.assetAvailability.findMany({
      where: { assetId: f.asset, status: 'AVAILABLE' }
    });
    expect(windows).toHaveLength(1);
    const start = new Date('2099-10-20T01:00Z');
    const end = new Date('2099-10-20T06:00Z');
    const attempts = await Promise.allSettled([book(f, start, end), book(f, start, end)]);
    expect(attempts.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(await prisma.rentalOrder.count({ where: { assetId: f.asset, status: 'PENDING_PAYMENT' } })).toBe(
      1
    );
    const previous = await prisma.rentalOrder.findUniqueOrThrow({ where: { id: old.id } });
    expect(previous.specificationSnapshot.availability.startAt).toBe('2099-10-20T02:00:00.000Z');
    expect(previous.bookingStartAt.toISOString()).toBe('2099-10-20T02:00:00.000Z');
  });
  it('paginates tied-timestamp notifications with global unread counts independent of filter/page', async () => {
    const f = await fixture();
    const createdAt = new Date('2026-10-19T00:00Z');
    await prisma.notification.createMany({
      data: Array.from({ length: 61 }, (_, index) => ({
        userId: f.buyer,
        type: 'PAYMENT_SUCCEEDED',
        title: `Pagination fixture ${index}`,
        message: 'Synthetic only',
        readAt: index < 50 ? createdAt : null,
        createdAt
      }))
    });
    const seen = new Set();
    for (let page = 1; page <= 4; page++) {
      const result = await notifications.listMine(auth(f.buyer), { page, limit: 20 });
      expect(result.counts).toEqual({ all: 61, unread: 11, read: 50 });
      result.items.forEach((item) => seen.add(item.id));
    }
    expect(seen.size).toBe(61);
    const unread = await notifications.listMine(auth(f.buyer), { read: 'UNREAD', page: 1, limit: 20 });
    expect(unread.items).toHaveLength(11);
    expect(unread.counts).toEqual({ all: 61, unread: 11, read: 50 });
    expect(await notifications.markAllRead(auth(f.buyer))).toMatchObject({ updatedCount: 11 });
    expect((await notifications.listMine(auth(f.buyer), { read: 'UNREAD' })).counts).toEqual({
      all: 61,
      unread: 0,
      read: 61
    });
  });
  afterAll(async () => {
    if (!safeDatabase) return;
    for (const f of fixtures) {
      const ids = [f.buyer, f.seller, f.admin];
      await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
      await prisma.walletTransaction.deleteMany({ where: { userId: { in: ids } } });
      await prisma.idempotencyRecord.deleteMany({ where: { userId: { in: ids } } });
      await prisma.payment.deleteMany({ where: { payerId: f.buyer } });
      await prisma.orderTimelineEvent.deleteMany({
        where: { OR: [{ rentalOrder: { assetId: f.asset } }, { order: { assetId: f.asset } }] }
      });
      await prisma.order.deleteMany({ where: { assetId: f.asset } });
      await prisma.rentalOrder.deleteMany({ where: { assetId: f.asset } });
      await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
      await prisma.bid.deleteMany({ where: { assetId: f.asset } });
      await prisma.auction.deleteMany({ where: { creatorId: f.buyer } });
      await prisma.serviceRequest.deleteMany({ where: { buyerId: f.buyer } });
      await prisma.asset.deleteMany({ where: { id: f.asset } });
      await prisma.category.deleteMany({ where: { id: f.category } });
      await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
    await prisma.$disconnect();
  });

  it.each(cases)(
    '$id: database, payment, receipt and wallet all use the independently expected amount',
    async (scenario) => {
      const f = await fixture(scenario.unit, scenario.rate);
      const start = new Date(scenario.startAt || '2099-10-20T02:00Z');
      const end = scenario.endAt
        ? new Date(scenario.endAt)
        : new Date(+start + (scenario.milliseconds ?? scenario.minutes * 60000));
      const order = await book(f, start, end);
      expect(order.billableUnits).toBe(scenario.expectedUnits);
      expect(order.priceAmount).toBe(scenario.expectedTotal);
      expect(order.unitPriceAmount).toBe(scenario.rate);
      await prisma.asset.update({
        where: { id: f.asset },
        data: { metadata: { rentalPricing: { unitPriceAmount: 999999 } } }
      });
      const receipt = await assertCharge(
        f,
        'RENTAL_ORDER',
        order,
        scenario.expectedTotal,
        'DURATION_RATE',
        scenario.expectedUnits
      );
      expect(receipt.transaction.pricing.unitPriceAmount).toBe(scenario.rate);
      expect(receipt.transaction.pricing.durationUnit).toBe(scenario.unit.trim().toLowerCase());
    }
  );

  it.each([
    ['hour', 800000, 180, 800000],
    ['day', 2000000, 4320, 2500000]
  ])(
    'reverse %s quote is a total, never multiplied again at award/payment',
    async (unit, rate, minutes, agreedTotal) => {
      const f = await fixture(unit, rate);
      const startAt = new Date('2099-10-20T02:00Z');
      const endAt = new Date(+startAt + minutes * 60000);
      const { auction, bid } = await createReverseOffer(f, { startAt, endAt, amount: agreedTotal });
      const selected = await auctions.selectWinner(auction.id, auth(f.buyer), bid.id);
      expect(selected.order.amount).toBe(agreedTotal);
      const stored = await prisma.order.findUniqueOrThrow({ where: { id: selected.order.id } });
      expect(stored.durationUnit).toBe('auction');
      await assertCharge(f, 'AUCTION_ORDER', stored, agreedTotal, 'FIXED_OFFER', 1);
    }
  );

  it.each([false, true])(
    'allows only one overlapping commitment across Direct and Reverse (reverse queued first: %s)',
    async (reverseFirst) => {
      const f = await fixture('hour', 100000);
      const direct = await fixture('hour', 100000);
      const startAt = new Date('2099-10-20T02:00Z');
      const endAt = new Date('2099-10-20T05:00Z');
      const { request, auction, bid } = await createReverseOffer(f, {
        startAt,
        endAt,
        amount: 250000
      });
      const award = () => auctions.selectWinner(auction.id, auth(f.buyer), bid.id);
      const reserve = () =>
        rentals.create(auth(direct.buyer), user(direct.buyer), {
          availabilityId: f.slot.id,
          startAt,
          endAt
        });
      const operations = reverseFirst ? [award, reserve] : [reserve, award];
      const results = await Promise.allSettled(operations.map((operation) => operation()));

      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.filter((result) => result.status === 'rejected');
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toMatchObject({ statusCode: 409 });
      const rentalOrders = await prisma.rentalOrder.findMany({ where: { assetId: f.asset } });
      const reverseOrders = await prisma.order.findMany({ where: { assetId: f.asset } });
      expect(rentalOrders.length + reverseOrders.length).toBe(1);
      const reservations = await prisma.assetAvailability.findMany({
        where: { assetId: f.asset, status: 'RESERVED' }
      });
      expect(reservations).toHaveLength(1);
      expect(reservations[0]).toMatchObject({ startAt, endAt });
      expect(await prisma.payment.count({ where: { payerId: { in: [f.buyer, direct.buyer] } } })).toBe(0);
      expect(
        await prisma.walletTransaction.count({ where: { userId: { in: [f.buyer, direct.buyer] } } })
      ).toBe(0);
      const storedAuction = await prisma.auction.findUniqueOrThrow({ where: { id: auction.id } });
      const storedRequest = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: request.id } });
      const storedBid = await prisma.bid.findUniqueOrThrow({ where: { id: bid.id } });
      if (reverseOrders.length) {
        expect(reverseOrders[0]).toMatchObject({ buyerId: f.buyer, amount: expect.anything() });
        expect(Number(reverseOrders[0].amount)).toBe(250000);
        expect(storedAuction.status).toBe('CLOSED');
        expect(storedRequest.status).toBe('CLOSED');
        expect(storedBid.status).toBe('WINNING');
      } else {
        expect(rentalOrders[0].buyerId).toBe(direct.buyer);
        expect(Number(rentalOrders[0].priceAmount)).toBe(300000);
        expect(storedAuction.status).toBe('OPEN');
        expect(storedRequest.status).toBe('ON_AUCTION');
        expect(storedBid.status).toBe('ACTIVE');
      }
    }
  );

  it.each([
    ['hour', 800000, '2099-10-21T23:30:00+07:00', '2099-10-22T02:45:00+07:00', 0.29],
    ['day', 2000000, '2099-12-31T09:15:00+07:00', '2100-01-03T09:45:00+07:00', 5500000]
  ])(
    'freezes an adjusted %s interval and its agreed total across award, debit and receipt',
    async (unit, rate, offeredStartAt, offeredEndAt, agreedTotal) => {
      const f = await fixture(unit, rate);
      const startAt = new Date('2099-10-20T02:00Z');
      const endAt = new Date('2099-10-20T05:00Z');
      const { request, auction, bid } = await createReverseOffer(f, {
        startAt,
        endAt,
        amount: agreedTotal
      });
      await bids.withdraw(bid.id, auth(f.seller, 'VENDOR'));
      const adjusted = await bids.create(auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
        auctionId: auction.id,
        assetId: f.asset,
        amount: agreedTotal,
        offeredStartAt: new Date(offeredStartAt),
        offeredEndAt: new Date(offeredEndAt),
        currency: 'IDR'
      });
      const selected = await auctions.selectWinner(auction.id, auth(f.buyer), adjusted.id);
      const stored = await prisma.order.findUniqueOrThrow({ where: { id: selected.order.id } });
      expect(stored.bookingStartAt).toEqual(new Date(offeredStartAt));
      expect(stored.bookingEndAt).toEqual(new Date(offeredEndAt));
      expect((await prisma.serviceRequest.findUniqueOrThrow({ where: { id: request.id } })).startAt).toEqual(
        startAt
      );
      await assertCharge(f, 'AUCTION_ORDER', stored, agreedTotal, 'FIXED_OFFER', 1);
      expect(
        (await prisma.assetAvailability.findUniqueOrThrow({ where: { id: stored.availabilityId } })).status
      ).toBe('RESERVED');
    }
  );

  it('rejects overflow with no order or reservation, and does not trust a browser-supplied amount', async () => {
    const f = await fixture('day', 999999999999.99);
    await expect(book(f, new Date('2099-10-20'), new Date('2099-10-22'))).rejects.toMatchObject({
      statusCode: 409
    });
    expect(await prisma.rentalOrder.count({ where: { assetId: f.asset } })).toBe(0);
    expect((await prisma.assetAvailability.findUniqueOrThrow({ where: { id: f.slot.id } })).status).toBe(
      'AVAILABLE'
    );
    const g = await fixture();
    const parsed = createRentalSchema.parse({
      availabilityId: g.slot.id,
      startAt: '2099-10-20T09:00:00+07:00',
      endAt: '2099-10-20T12:00:00+07:00',
      priceAmount: 1,
      billableUnits: 1
    });
    const order = await rentals.create(auth(g.buyer), user(g.buyer), parsed);
    expect(order.priceAmount).toBe(2400000);
  });

  it('handles one-cent shortfall and concurrent payment without duplicate debit', async () => {
    const f = await fixture('hour', 0.1);
    const order = await book(f);
    await wallets.topUp(auth(f.buyer), { amount: 0.29, currency: 'IDR' }, randomUUID());
    const payload = { targetType: 'RENTAL_ORDER', targetId: order.id };
    await expect(payments.create(auth(f.buyer), user(f.buyer), payload, randomUUID())).rejects.toMatchObject({
      statusCode: 409
    });
    expect(Number((await prisma.wallet.findUniqueOrThrow({ where: { userId: f.buyer } })).balance)).toBe(
      0.29
    );
    expect(await prisma.payment.count({ where: { rentalOrderId: order.id } })).toBe(0);
    await wallets.topUp(auth(f.buyer), { amount: 0.01, currency: 'IDR' }, randomUUID());
    const attempts = await Promise.allSettled([
      payments.create(auth(f.buyer), user(f.buyer), payload, randomUUID()),
      payments.create(auth(f.buyer), user(f.buyer), payload, randomUUID())
    ]);
    expect(attempts.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.payment.count({ where: { rentalOrderId: order.id } })).toBe(1);
    expect(Number((await prisma.wallet.findUniqueOrThrow({ where: { userId: f.buyer } })).balance)).toBe(0);
  });

  it.each(['hour', 'day'])(
    'admin mark-as-paid for %s preserves amount and does not debit wallet',
    async (unit) => {
      const f = await fixture(unit, 800000.5);
      const order = await book(f);
      config.ensureConfig.mockResolvedValue({ ...base, paymentSimulationMode: 'MARK_AS_PAID' });
      const { data: payment } = await payments.markAsPaid(
        auth(f.admin, 'ADMIN'),
        { targetType: 'RENTAL_ORDER', targetId: order.id },
        randomUUID()
      );
      expect(payment.amount).toBe(unit === 'hour' ? 2400001.5 : 800000.5);
      expect(await prisma.walletTransaction.count({ where: { userId: f.buyer, type: 'PAYMENT' } })).toBe(0);
      expect((await payments.getReceipt('RENTAL_ORDER', order.id, auth(f.buyer))).payment.amount).toBe(
        payment.amount
      );
    }
  );

  it('rejects expired/cancelled payment, out-of-hours and cross-window bookings without charging', async () => {
    const hours = {
      timeZone: 'Asia/Jakarta',
      daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
      opensAt: '09:00',
      closesAt: '17:00'
    };
    const f = await fixture('hour', 800000, { operatingHours: hours });
    await expect(book(f, new Date('2099-10-20T01:59Z'), new Date('2099-10-20T05:00Z'))).rejects.toMatchObject(
      { statusCode: 409 }
    );
    expect(await prisma.rentalOrder.count({ where: { assetId: f.asset } })).toBe(0);
    const order = await book(f);
    await wallets.topUp(auth(f.buyer), { amount: 2400000, currency: 'IDR' }, randomUUID());
    await prisma.rentalOrder.update({
      where: { id: order.id },
      data: { paymentExpiresAt: new Date(Date.now() - 60000) }
    });
    await expect(
      payments.create(
        auth(f.buyer),
        user(f.buyer),
        { targetType: 'RENTAL_ORDER', targetId: order.id },
        randomUUID()
      )
    ).rejects.toMatchObject({ statusCode: 409 });
    await rentals.cancel(order.id, auth(f.buyer));
    await expect(
      payments.create(
        auth(f.buyer),
        user(f.buyer),
        { targetType: 'RENTAL_ORDER', targetId: order.id },
        randomUUID()
      )
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(Number((await prisma.wallet.findUniqueOrThrow({ where: { userId: f.buyer } })).balance)).toBe(
      2400000
    );
    expect(await prisma.payment.count({ where: { rentalOrderId: order.id } })).toBe(0);
  });

  it('enforces the wallet upper bound atomically without a failed top-up ledger entry', async () => {
    const f = await fixture();
    await wallets.topUp(auth(f.buyer), { amount: 999999999999.99, currency: 'IDR' }, randomUUID());
    await expect(
      wallets.topUp(auth(f.buyer), { amount: 0.01, currency: 'IDR' }, randomUUID())
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(Number((await prisma.wallet.findUniqueOrThrow({ where: { userId: f.buyer } })).balance)).toBe(
      999999999999.99
    );
    expect(await prisma.walletTransaction.count({ where: { userId: f.buyer } })).toBe(1);
  });

  it.each(['hour', 'day'])('KYC applies to the calculated %s total at the exact threshold', async (unit) => {
    const f = await fixture(unit);
    config.ensureConfig.mockResolvedValue({ ...base, buyerKycThresholdAmount: 2400000 });
    await prisma.user.update({ where: { id: f.buyer }, data: { verificationStatus: 'UNVERIFIED' } });
    await expect(
      rentals.create(
        auth(f.buyer),
        { ...user(f.buyer), verificationStatus: 'UNVERIFIED' },
        {
          availabilityId: f.slot.id,
          startAt: new Date('2099-10-20T02:00Z'),
          endAt: new Date(unit === 'hour' ? '2099-10-20T05:00Z' : '2099-10-23T02:00Z')
        }
      )
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(await prisma.rentalOrder.count({ where: { assetId: f.asset } })).toBe(0);
    expect((await prisma.assetAvailability.findUniqueOrThrow({ where: { id: f.slot.id } })).status).toBe(
      'AVAILABLE'
    );
  });

  it('does not combine differently priced windows into an unstated average, and allows adjacent orders', async () => {
    const f = await fixture('hour', 100000, {
      startAt: new Date('2099-10-20T02:00Z'),
      endAt: new Date('2099-10-20T03:00Z')
    });
    const second = await prisma.assetAvailability.create({
      data: {
        assetId: f.asset,
        startAt: new Date('2099-10-20T03:00Z'),
        endAt: new Date('2099-10-20T04:00Z'),
        status: 'AVAILABLE',
        priceAmount: 200000,
        currency: 'IDR'
      }
    });
    await expect(book(f, new Date('2099-10-20T02:00Z'), new Date('2099-10-20T04:00Z'))).rejects.toMatchObject(
      { statusCode: 409 }
    );
    expect(await prisma.rentalOrder.count({ where: { assetId: f.asset } })).toBe(0);
    const firstOrder = await book(f, new Date('2099-10-20T02:00Z'), new Date('2099-10-20T03:00Z'));
    f.slot = second;
    const secondOrder = await book(f, new Date('2099-10-20T03:00Z'), new Date('2099-10-20T04:00Z'));
    expect(firstOrder.priceAmount).toBe(100000);
    expect(secondOrder.priceAmount).toBe(200000);
  });
});
