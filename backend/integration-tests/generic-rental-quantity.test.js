const { randomUUID } = require('node:crypto');
const { mkdir, writeFile } = require('node:fs/promises');
const path = require('node:path');
const bcrypt = require('bcrypt');
const http = require('supertest');
jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({
    sellerKybRequired: false,
    buyerKycRequired: false,
    buyerKycThresholdAmount: null,
    listingApprovalRequired: false,
    defaultCurrency: 'IDR',
    paymentSimulationMode: 'WALLET'
  })
}));
const prisma = require('../src/config/prisma');
const app = require('../src/app');
const config = require('../src/modules/marketplace-config/marketplace-config.service');
const { assignFixtureRoles } = require('./support/fixture-roles');
const rentals = require('../src/modules/rentals/rental.service');
const bids = require('../src/modules/bids/bid.service');
const auctions = require('../src/modules/auctions/auction.service');
const orders = require('../src/modules/orders/order.service');
const serviceRequests = require('../src/modules/service-requests/service-request.service');
const catalog = require('../src/modules/rentals/rental-catalog.service');
const maintenance = require('../src/modules/inventory-maintenance/inventory-maintenance.service');
const pools = require('../src/modules/inventory-pools/inventory-pool.service');
const audit = require('../src/modules/audit-logs/audit-log.service');
const assets = require('../src/modules/assets/asset.service');
const availabilityService = require('../src/modules/availabilities/availability.service');
const wallets = require('../src/modules/wallets/wallet.service');
const payments = require('../src/modules/payments/payment.service');
const { expirePendingRentals } = require('../src/modules/rentals/rental-expiration.service');
const { expirePendingOrders } = require('../src/modules/orders/order-expiration.service');
const { reservePooledRange } = require('../src/modules/availabilities/inventory-capacity');
const { releaseAvailability } = require('../src/modules/availabilities/availability-release.service');
const { periodRuns } = require('../src/utils/quantity-periods');

const startAt = new Date('2099-10-20T07:00Z');
const endAt = new Date('2099-10-20T15:00Z');
const auth = (userId, role = 'BUYER') => ({ userId, roles: [role] });
const user = (id, role = 'BUYER') => ({ id, roles: [role], verificationStatus: 'VERIFIED' });
let f;
const book = (quantity, extra = {}, buyer = f.buyer) =>
  rentals.create(auth(buyer), user(buyer), { availabilityId: f.slot.id, startAt, endAt, quantity, ...extra });
async function award(auction, bid) {
  const selected = await auctions.selectWinner(auction.id, auth(f.buyer), bid.id);
  return orders.getById(selected.order.id, auth(f.buyer));
}
async function offer(quantity = 6, amount = 8000000, requested = {}, auctionOverrides = {}) {
  const request = await prisma.serviceRequest.create({
    data: {
      buyerId: f.buyer,
      categoryId: f.category,
      requestType: 'OTHER',
      title: 'Generic equivalent units',
      startAt,
      endAt,
      maxBudget: 8000000,
      quantity: 6,
      maxQuantity: 7,
      status: 'ON_AUCTION',
      ...requested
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
      endAt: new Date(Date.now() + 3600000),
      startingPrice: 8000000,
      ...auctionOverrides
    }
  });
  const bid = await bids.create(auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
    auctionId: auction.id,
    assetId: f.asset,
    quantity,
    amount
  });
  return { request, auction, bid };
}
async function pay(targetType, order, expected) {
  await wallets.topUp(auth(f.buyer), { amount: expected, currency: 'IDR' }, randomUUID());
  const key = randomUUID();
  const payload = { targetType, targetId: order.id };
  const { data: payment } = await payments.create(auth(f.buyer), user(f.buyer), payload, key);
  const replay = await payments.create(auth(f.buyer), user(f.buyer), payload, key);
  expect(replay.data.id).toBe(payment.id);
  const receipt = await payments.getReceipt(targetType, order.id, auth(f.buyer));
  expect(payment.amount).toBe(expected);
  expect(receipt.transaction.pricing).toMatchObject({ quantity: order.quantity, totalAmount: expected });
  expect(Number((await prisma.wallet.findUniqueOrThrow({ where: { userId: f.buyer } })).balance)).toBe(0);
  return receipt;
}
const maintenancePayload = (quantity, extra = {}) => ({
  clientRequestId: randomUUID(),
  startAt,
  endAt,
  quantity,
  reason: 'Synthetic scheduled inspection',
  ...extra
});
const maintain = (quantity, extra = {}) =>
  maintenance.create(f.asset, auth(f.seller, 'VENDOR'), maintenancePayload(quantity, extra));

async function sharedPool(quantity = 7) {
  if (quantity !== 7)
    await prisma.asset.update({ where: { id: f.asset }, data: { totalQuantity: quantity } });
  const pool = await pools.create(auth(f.seller, 'VENDOR'), {
    physicalReference: 'POOL-' + f.asset,
    name: 'Synthetic shared physical supply',
    totalQuantity: quantity
  });
  await pools.link(pool.id, auth(f.seller, 'VENDOR'), f.asset);
  f.alias = await prisma.asset.create({
    data: {
      ownerId: f.seller,
      categoryId: f.category,
      name: 'Alternate offer for same supply',
      assetType: 'OTHER',
      status: 'ACTIVE',
      totalQuantity: quantity,
      baseLocation: 'Jakarta',
      metadata: { rentalPricing: { unitPriceAmount: 200000, currency: 'IDR' } }
    }
  });
  f.aliasSlot = await prisma.assetAvailability.create({
    data: {
      assetId: f.alias.id,
      startAt: f.slot.startAt,
      endAt: f.slot.endAt,
      priceAmount: 200000,
      currency: 'IDR',
      status: 'AVAILABLE'
    }
  });
  await pools.link(pool.id, auth(f.seller, 'VENDOR'), f.alias.id);
  return pool;
}
const aliasBook = (quantity, extra = {}, buyer = f.buyer2) =>
  book(quantity, { availabilityId: f.aliasSlot.id, ...extra }, buyer);
const minute = (offset) => new Date(+startAt + offset * 60000);
const period = (from, to, quantity) => ({
  startAt: minute(from).toISOString(),
  endAt: minute(to).toISOString(),
  quantity
});
const demand = () => [period(0, 120, 2), period(120, 360, 4), period(360, 480, 2)];
const phasedOffer = () => offer(4, 1200000, { quantity: 4, maxQuantity: null, quantityPeriods: demand() });
async function buffered(before = 15, after = 30, quantity = 1) {
  await prisma.asset.update({ where: { id: f.asset }, data: { totalQuantity: quantity } });
  return assets.update(f.asset, auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
    bufferBeforeMinutes: before,
    bufferAfterMinutes: after
  });
}

describe('PostgreSQL generic unit pools, quotes and reservations', () => {
  it('opens published supply across a pooled Reverse hold without erasing its commitment', async () => {
    await prisma.assetAvailability.delete({ where: { id: f.slot.id } });
    const { auction, bid } = await offer(2, 1000000, { quantity: 2, maxQuantity: null });
    const order = await award(auction, bid);
    const opened = await availabilityService.create(
      f.asset,
      auth(f.seller, 'VENDOR'),
      user(f.seller, 'VENDOR'),
      {
        startAt: new Date(+startAt - 3600000),
        endAt: new Date(+endAt + 3600000),
        priceAmount: 200000,
        currency: 'IDR'
      }
    );
    expect(opened.status).toBe('AVAILABLE');
    expect(
      (await prisma.assetAvailability.findUniqueOrThrow({ where: { id: order.availabilityId } })).status
    ).toBe('RESERVED');
    const calendar = await availabilityService.list(f.asset, auth(f.buyer), { view: 'calendar', limit: 100 });
    const supply = calendar.items.find((item) => item.id === opened.id);
    expect(supply.capacitySegments.some((segment) => segment.availableQuantity === 5)).toBe(true);
  });

  it('does not revive a cancelled pooled reservation through manual availability editing', async () => {
    const booking = await book(2);
    await rentals.cancel(booking.id, auth(f.buyer));
    await expect(
      availabilityService.update(
        f.asset,
        booking.availabilityId,
        auth(f.seller, 'VENDOR'),
        user(f.seller, 'VENDOR'),
        { status: 'AVAILABLE' }
      )
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(
      (await prisma.assetAvailability.findUniqueOrThrow({ where: { id: booking.availabilityId } })).status
    ).toBe('CANCELLED');
  });

  it('retains an already-open window when listing availability from a later instant', async () => {
    const result = await availabilityService.list(f.asset, auth(f.seller, 'VENDOR'), {
      startFrom: startAt,
      limit: 100
    });
    expect(result.items.some((slot) => slot.id === f.slot.id)).toBe(true);
  });

  it('keeps unselected price ranges in the histogram when filtering dates and price together', async () => {
    await sharedPool();
    await prisma.assetAvailability.update({ where: { id: f.aliasSlot.id }, data: { priceAmount: 400000 } });
    const result = await catalog.list(auth(f.buyer), {
      categoryId: f.category,
      bookingStartAt: startAt,
      bookingEndAt: endAt,
      minPrice: 100000,
      maxPrice: 300000,
      quantity: 1
    });
    expect(result.items.map((row) => row.asset.id)).toEqual([f.asset]);
    expect(result.facets.listingPrices.sort((a, b) => a - b)).toEqual([200000, 400000]);
  });
  beforeEach(async () => {
    f = {
      buyer: randomUUID(),
      buyer2: randomUUID(),
      seller: randomUUID(),
      category: randomUUID(),
      asset: randomUUID()
    };
    await prisma.user.createMany({
      data: [f.buyer, f.buyer2, f.seller].map((id) => ({
        id,
        name: 'Synthetic quantity identity',
        email: id + '@example.test',
        passwordHash: 'integration-only-not-login',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED'
      }))
    });
    await assignFixtureRoles(prisma, [
      [f.buyer, 'BUYER'],
      [f.buyer2, 'BUYER'],
      [f.seller, 'VENDOR']
    ]);
    await prisma.category.create({
      data: {
        id: f.category,
        name: 'Generic pool',
        slug: f.category,
        durationUnit: 'hour',
        status: 'ACTIVE'
      }
    });
    await prisma.asset.create({
      data: {
        id: f.asset,
        ownerId: f.seller,
        categoryId: f.category,
        name: 'Equivalent units',
        assetType: 'OTHER',
        status: 'ACTIVE',
        totalQuantity: 7,
        baseLocation: 'Jakarta',
        metadata: { rentalPricing: { unitPriceAmount: 200000, currency: 'IDR' } }
      }
    });
    f.slot = await prisma.assetAvailability.create({
      data: {
        assetId: f.asset,
        startAt: new Date('2099-10-01'),
        endAt: new Date('2100-01-01'),
        status: 'AVAILABLE',
        priceAmount: 200000,
        currency: 'IDR'
      }
    });
  });
  afterEach(async () => {
    const ids = [f.buyer, f.buyer2, f.seller];
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
    await prisma.orderTimelineEvent.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.payment.deleteMany({ where: { payerId: { in: ids } } });
    await prisma.walletTransaction.deleteMany({ where: { userId: { in: ids } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
    await prisma.idempotencyRecord.deleteMany({ where: { userId: { in: ids } } });
    await prisma.order.deleteMany({ where: { vendorId: f.seller } });
    await prisma.rentalOrder.deleteMany({ where: { vendorId: f.seller } });
    await prisma.bid.deleteMany({ where: { bidderId: f.seller } });
    await prisma.auction.deleteMany({ where: { creatorId: { in: ids } } });
    await prisma.serviceRequest.deleteMany({ where: { buyerId: { in: ids } } });
    await prisma.asset.deleteMany({ where: { ownerId: { in: ids } } });
    await prisma.inventoryPool.deleteMany({ where: { ownerId: { in: ids } } });
    await prisma.category.deleteMany({ where: { id: { in: [f.category, ...(f.extraCategories || [])] } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  });
  afterAll(() => prisma.$disconnect());

  it('reserves 6 of 7, exposes the one remaining unit, and charges the full duration-times-quantity', async () => {
    const order = await book(6);
    expect(order).toMatchObject({ quantity: 6, billableUnits: 8, priceAmount: 9600000 });
    expect(order.availabilityId).not.toBe(f.slot.id);
    expect(order.specificationSnapshot.availability.quantity).toBe(6);
    expect((await prisma.assetAvailability.findUniqueOrThrow({ where: { id: f.slot.id } })).status).toBe(
      'AVAILABLE'
    );
    const calendar = await availabilityService.list(f.asset, auth(f.buyer), { view: 'calendar' });
    const supply = calendar.items.find((item) => item.id === f.slot.id);
    expect(supply.capacitySegments.find((segment) => +segment.startAt === +startAt).availableQuantity).toBe(
      1
    );
    await expect(book(2, {}, f.buyer2)).rejects.toMatchObject({ statusCode: 409 });
    await book(1, {}, f.buyer2);
    const receipt = await pay('RENTAL_ORDER', order, 9600000);
    expect(receipt.transaction.pricing.basis).toBe('DURATION_RATE');
  });
  it('uses the same quantity mechanism for daily rentals', async () => {
    await prisma.category.update({ where: { id: f.category }, data: { durationUnit: 'day' } });
    const order = await book(4, { endAt: new Date(+startAt + 3 * 86400000) });
    expect(order).toMatchObject({ quantity: 4, billableUnits: 3, priceAmount: 2400000 });
  });
  it('persists a discounted 6-unit reverse total exactly once through award, wallet and receipt', async () => {
    const { auction, bid } = await offer();
    expect(bid.offerSnapshot).toMatchObject({ quantity: 6, requestedQuantity: 6, requestedMaxQuantity: 7 });
    const order = await award(auction, bid);
    expect(order).toMatchObject({ quantity: 6, amount: 8000000, billableUnits: 1 });
    expect(order.specificationSnapshot.availability.quantity).toBe(6);
    const receipt = await pay('AUCTION_ORDER', order, 8000000);
    expect(receipt.transaction.pricing.basis).toBe('FIXED_OFFER');
    await expect(book(2)).rejects.toMatchObject({ statusCode: 409 });
    await book(1);
  });
  it.each([1, 5, 8])(
    'rejects a %i-unit offer for a 6-7 unit request before a bid is written',
    async (quantity) => {
      await expect(offer(quantity)).rejects.toMatchObject({ statusCode: 409 });
      expect(await prisma.bid.count({ where: { bidderId: f.seller } })).toBe(0);
    }
  );
  it('revalidates stock at award, rather than trusting earlier bid eligibility', async () => {
    const { auction, bid } = await offer();
    await book(2, {}, f.buyer2);
    await expect(auctions.selectWinner(auction.id, auth(f.buyer), bid.id)).rejects.toMatchObject({
      statusCode: 409
    });
    expect(await prisma.order.count({ where: { auctionId: auction.id } })).toBe(0);
    expect((await prisma.bid.findUniqueOrThrow({ where: { id: bid.id } })).status).toBe('ACTIVE');
  });
  it('serializes two buyers competing for more than the remaining capacity', async () => {
    const results = await Promise.allSettled([book(4), book(4, {}, f.buyer2)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    const reserved = await prisma.assetAvailability.aggregate({
      where: { assetId: f.asset, status: 'RESERVED' },
      _sum: { quantity: true }
    });
    expect(reserved._sum.quantity).toBe(4);
  });
  it('shares the same capacity boundary for concurrent direct booking and reverse award', async () => {
    const { auction, bid } = await offer(6);
    const results = await Promise.allSettled([
      book(2, {}, f.buyer2),
      auctions.selectWinner(auction.id, auth(f.buyer), bid.id)
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    const rows = await prisma.assetAvailability.findMany({ where: { assetId: f.asset, status: 'RESERVED' } });
    expect(rows.reduce((sum, item) => sum + item.quantity, 0)).toBeLessThanOrEqual(7);
  });
  it('releases only the cancelled reservation and keeps the published window and other booking', async () => {
    const first = await book(4);
    const second = await book(3, {}, f.buyer2);
    await rentals.cancel(first.id, auth(f.buyer));
    await book(4);
    await expect(book(1)).rejects.toMatchObject({ statusCode: 409 });
    expect((await prisma.rentalOrder.findUniqueOrThrow({ where: { id: second.id } })).status).toBe(
      'PENDING_PAYMENT'
    );
    expect((await prisma.assetAvailability.findUniqueOrThrow({ where: { id: f.slot.id } })).status).toBe(
      'AVAILABLE'
    );
  });
  it('supports adjacent reservations and rejects shortages only in the middle of a selected range', async () => {
    const middle = new Date(+startAt + 4 * 3600000);
    await book(5, { endAt: middle });
    await book(6, { startAt: middle }, f.buyer2);
    await book(1);
    await expect(book(1)).rejects.toMatchObject({ statusCode: 409 });
  });
  it('rejects reducing stock below commitments or editing/blocking their calendar', async () => {
    await book(6);
    await expect(
      assets.update(f.asset, auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), { totalQuantity: 5 })
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      availabilityService.cancel(f.asset, f.slot.id, auth(f.seller, 'VENDOR'))
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      availabilityService.create(f.asset, auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
        startAt,
        endAt,
        status: 'BLOCKED'
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect((await prisma.asset.findUniqueOrThrow({ where: { id: f.asset } })).totalQuantity).toBe(7);
  });
  it('enforces capacity at the database boundary even if application validation is bypassed', async () => {
    await book(6);
    await expect(
      prisma.assetAvailability.create({
        data: {
          assetId: f.asset,
          startAt,
          endAt,
          status: 'RESERVED',
          quantity: 2,
          pooledReservation: true
        }
      })
    ).rejects.toThrow('rental_inventory_capacity');
    await expect(prisma.asset.update({ where: { id: f.asset }, data: { totalQuantity: 5 } })).rejects.toThrow(
      'rental_inventory_capacity'
    );
  });
  it('does not turn a released pooled reservation into duplicate published availability', async () => {
    const asset = await prisma.asset.findUniqueOrThrow({ where: { id: f.asset } });
    const reserved = await prisma.$transaction((tx) =>
      reservePooledRange(tx, asset, f.slot, startAt, endAt, 'IDR', 7)
    );
    await prisma.$transaction((tx) => releaseAvailability(tx, reserved.id));
    await prisma.$transaction((tx) => releaseAvailability(tx, reserved.id));
    expect(await prisma.assetAvailability.count({ where: { assetId: f.asset, status: 'AVAILABLE' } })).toBe(
      1
    );
    await book(7);
  });
  it('expires an unpaid quantity hold without releasing another buyer reservation', async () => {
    const first = await book(4);
    await book(3, {}, f.buyer2);
    await prisma.rentalOrder.update({
      where: { id: first.id },
      data: { paymentExpiresAt: new Date(Date.now() - 60000) }
    });
    const result = await expirePendingRentals({ rentalIds: [first.id] });
    expect(result.expired).toBe(1);
    await book(4);
    await expect(book(1)).rejects.toMatchObject({ statusCode: 409 });
  });
  it('freezes booked and quoted quantities against later mutation', async () => {
    const first = await book(2);
    await expect(
      prisma.rentalOrder.update({ where: { id: first.id }, data: { quantity: 1 } })
    ).rejects.toThrow('immutable');
    await rentals.cancel(first.id, auth(f.buyer));
    const { auction, bid } = await offer(7);
    await expect(prisma.bid.update({ where: { id: bid.id }, data: { quantity: 6 } })).rejects.toThrow(
      'immutable'
    );
    const order = await award(auction, bid);
    await expect(prisma.order.update({ where: { id: order.id }, data: { quantity: 1 } })).rejects.toThrow(
      'immutable'
    );
  });
  it('enforces the existing operating-hour rule for every pooled unit', async () => {
    await prisma.assetAvailability.update({
      where: { id: f.slot.id },
      data: {
        operatingHours: {
          timeZone: 'Asia/Jakarta',
          daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
          opensAt: '09:00',
          closesAt: '17:00'
        }
      }
    });
    await expect(book(6)).rejects.toMatchObject({ statusCode: 409 });
    const order = await book(6, {
      startAt: new Date('2099-10-20T02:00Z'),
      endAt: new Date('2099-10-20T10:00Z')
    });
    expect(order.quantity).toBe(6);
    await expect(offer()).rejects.toMatchObject({ statusCode: 409 });
  });
  it('creates a pooled listing and quantity bounds through the actual services, not metadata attributes', async () => {
    const asset = await assets.create(auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
      name: 'Generic inventory pool',
      categoryId: f.category,
      assetType: 'OTHER',
      purpose: 'INVENTORY',
      baseLocation: 'Jakarta',
      totalQuantity: 5,
      defaultPriceAmount: 250000
    });
    expect(asset).toMatchObject({ totalQuantity: 5, status: 'INVENTORY' });
    const request = await serviceRequests.create(auth(f.buyer), user(f.buyer), {
      requestType: 'OTHER',
      categoryId: f.category,
      title: 'Six equivalent units',
      startAt,
      endAt,
      quantity: 6,
      maxQuantity: 7
    });
    expect(request).toMatchObject({ quantity: 6, maxQuantity: 7 });
    await expect(
      serviceRequests.update(request.id, auth(f.buyer), user(f.buyer), { quantity: 8 })
    ).rejects.toMatchObject({ statusCode: 400 });
  });
  it('accepts a seven-unit offer within the buyer range without multiplying its fixed total', async () => {
    const { auction, bid } = await offer(7);
    const order = await award(auction, bid);
    expect(order).toMatchObject({ quantity: 7, amount: 8000000 });
    await expect(book(1)).rejects.toMatchObject({ statusCode: 409 });
  });
  it('also serializes concurrent database inserts which bypass the service lock', async () => {
    const create = () =>
      prisma.assetAvailability.create({
        data: {
          assetId: f.asset,
          startAt,
          endAt,
          status: 'RESERVED',
          quantity: 4,
          pooledReservation: true
        }
      });
    const results = await Promise.allSettled([create(), create()]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
  });
  it('allows increasing stock without modifying already-frozen booked quantities or rates', async () => {
    const first = await book(6);
    await assets.update(f.asset, auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), { totalQuantity: 10 });
    await book(4, {}, f.buyer2);
    const original = await rentals.getById(first.id, auth(f.buyer));
    expect(original).toMatchObject({ quantity: 6, priceAmount: 9600000 });
    expect(original.specificationSnapshot.listing.totalQuantity).toBe(7);
    await expect(book(1)).rejects.toMatchObject({ statusCode: 409 });
  });
  it('applies KYC to the quantity-adjusted total, not the one-unit price', async () => {
    await prisma.user.update({ where: { id: f.buyer }, data: { verificationStatus: 'UNVERIFIED' } });
    config.ensureConfig.mockResolvedValueOnce({
      sellerKybRequired: false,
      buyerKycRequired: false,
      buyerKycThresholdAmount: 2400000,
      defaultCurrency: 'IDR',
      paymentSimulationMode: 'WALLET'
    });
    await expect(book(2)).rejects.toMatchObject({ statusCode: 403 });
    expect(await prisma.assetAvailability.count({ where: { assetId: f.asset, status: 'RESERVED' } })).toBe(0);
  });
  it('releases a cancelled reverse offer while leaving a direct booking occupied', async () => {
    const { auction, bid } = await offer(6);
    const order = await award(auction, bid);
    await book(1, {}, f.buyer2);
    await orders.cancel(order.id, auth(f.buyer));
    await book(6);
    await expect(book(1)).rejects.toMatchObject({ statusCode: 409 });
  });
  it('shows combined Direct and Reverse holds to anonymous Buyers and releases only the cancelled quantities', async () => {
    const direct = await book(2);
    const { auction, bid } = await offer(5, 5000000, { quantity: 5, maxQuantity: 5 });
    const reverse = await award(auction, bid);
    const remaining = async () => {
      const response = await http(app).get(`/api/v1/public/listings/${f.asset}/availabilities?limit=100`);
      expect(response.status).toBe(200);
      const source = response.body.data.items.find((slot) => slot.status === 'AVAILABLE');
      const occupied = source.capacitySegments.filter(
        (segment) => Date.parse(segment.startAt) < +endAt && Date.parse(segment.endAt) > +startAt
      );
      expect(JSON.stringify(response.body)).not.toContain('buyerId');
      expect(JSON.stringify(response.body)).not.toContain('notes');
      return Math.min(...occupied.map((segment) => segment.availableQuantity));
    };
    expect(await remaining()).toBe(0);
    await expect(book(1, {}, f.buyer2)).rejects.toMatchObject({ statusCode: 409 });
    await orders.cancel(reverse.id, auth(f.buyer));
    expect(await remaining()).toBe(5);
    await rentals.cancel(direct.id, auth(f.buyer));
    expect(await remaining()).toBe(7);
  });
  it('accepts and validates quantity through authenticated HTTP and exposes remaining public calendar capacity', async () => {
    const password = 'Synthetic-' + randomUUID() + '!7a';
    const buyer = await prisma.user.update({
      where: { id: f.buyer },
      data: { passwordHash: await bcrypt.hash(password, 12), emailVerifiedAt: new Date() }
    });
    const login = await http(app).post('/api/v1/auth/login').send({ email: buyer.email, password });
    expect(login.status).toBe(200);
    const token = login.body.data.tokens.accessToken;
    const created = await http(app)
      .post('/api/v1/rentals')
      .auth(token, { type: 'bearer' })
      .send({ availabilityId: f.slot.id, startAt, endAt, quantity: 6 });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ quantity: 6, priceAmount: 9600000 });
    const rejected = await http(app)
      .post('/api/v1/rentals')
      .auth(token, { type: 'bearer' })
      .send({ availabilityId: f.slot.id, startAt, endAt, quantity: 1.5 });
    expect(rejected.status).toBe(400);
    const calendar = await http(app)
      .get('/api/v1/assets/' + f.asset + '/availabilities?view=calendar')
      .auth(token, { type: 'bearer' });
    expect(calendar.status).toBe(200);
    const supply = calendar.body.data.items.find((item) => item.id === f.slot.id);
    expect(
      supply.capacitySegments.find((segment) => segment.startAt === startAt.toISOString()).availableQuantity
    ).toBe(1);
    expect(JSON.stringify(supply)).not.toContain(buyer.email);
  });
  it('expires a reverse quantity hold without changing another buyer direct booking', async () => {
    const { auction, bid } = await offer(6);
    const order = await award(auction, bid);
    await book(1, {}, f.buyer2);
    await prisma.order.update({
      where: { id: order.id },
      data: { paymentExpiresAt: new Date(Date.now() - 60000) }
    });
    const result = await expirePendingOrders({ orderIds: [order.id] });
    expect(result.expired).toBe(1);
    await book(6);
    await expect(book(1)).rejects.toMatchObject({ statusCode: 409 });
  });
  it('exports authenticated calendar, slots and catalog responses for two partially overlapping bookings', async () => {
    await prisma.assetAvailability.update({
      where: { id: f.slot.id },
      data: { startAt: new Date('2099-10-22T00:00Z'), endAt: new Date('2099-10-22T13:00Z') }
    });
    await book(3, { startAt: new Date('2099-10-22T02:00Z'), endAt: new Date('2099-10-22T05:00Z') });
    await book(2, { startAt: new Date('2099-10-22T04:00Z'), endAt: new Date('2099-10-22T07:00Z') }, f.buyer2);
    const password = 'Synthetic-' + randomUUID() + '!7a';
    const buyer = await prisma.user.update({
      where: { id: f.buyer },
      data: { passwordHash: await bcrypt.hash(password, 12), emailVerifiedAt: new Date() }
    });
    const login = await http(app).post('/api/v1/auth/login').send({ email: buyer.email, password });
    expect(login.status).toBe(200);
    const token = login.body.data.tokens.accessToken;
    const paths = [
      '/api/v1/assets/' + f.asset + '/availabilities?view=calendar',
      '/api/v1/rentals/available-slots?location=Jakarta&limit=100',
      '/api/v1/rentals/catalog?categoryId=' + f.category
    ];
    const responses = [];
    for (const url of paths) {
      const response = await http(app).get(url).auth(token, { type: 'bearer' });
      expect(response.status).toBe(200);
      responses.push({ method: 'GET', url, status: response.status, body: response.body });
    }
    const source = responses[0].body.data.items.find((item) => item.id === f.slot.id);
    expect(source.capacitySegments.map((segment) => segment.availableQuantity)).toEqual([7, 4, 2, 5, 7]);
    expect(source.capacitySegments.map((segment) => segment.reservedQuantity)).toEqual([0, 3, 5, 2, 0]);
    expect(responses[1].body.data.items.some((item) => item.id === f.slot.id)).toBe(true);
    expect(responses[2].body.data.items[0].asset.id).toBe(f.asset);
    const exactSearch = {
      categoryId: f.category,
      bookingStartAt: '2099-10-22T03:00:00Z',
      bookingEndAt: '2099-10-22T06:00:00Z'
    };
    for (const [quantity, total] of [
      [2, 1],
      [3, 0]
    ]) {
      const result = await http(app)
        .get('/api/v1/rentals/catalog')
        .query({ ...exactSearch, quantity })
        .auth(token, { type: 'bearer' });
      expect(result.status).toBe(200);
      expect(result.body.data.meta.total).toBe(total);
    }
    for (const invalid of [
      { quantity: 2 },
      { bookingStartAt: exactSearch.bookingStartAt },
      { ...exactSearch, quantity: 1.5 },
      { ...exactSearch, bookingEndAt: exactSearch.bookingStartAt },
      { ...exactSearch, bookingStartAt: '2099-10-22' }
    ]) {
      const result = await http(app)
        .get('/api/v1/rentals/catalog')
        .query(invalid)
        .auth(token, { type: 'bearer' });
      expect(result.status).toBe(400);
      expect(result.body.message).toBe('Periksa kembali isian Anda.');
    }
    const output = path.resolve(__dirname, '../test-results/capacity-contract-example.json');
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(
      output,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          database: 'auction_imaniprima_codex',
          syntheticFixtureRemovedAfterTest: true,
          assetId: f.asset,
          sourceWindowId: f.slot.id,
          responses
        },
        null,
        2
      ) + '\n'
    );
  });
  it('finds exact quantity throughout the interval, rejects middle shortages and permits adjacent endpoints', async () => {
    await book(3, { endAt: new Date(+startAt + 3 * 3600000) });
    await book(2, { startAt: new Date(+startAt + 2 * 3600000), endAt: new Date(+startAt + 5 * 3600000) });
    const query = { categoryId: f.category, bookingStartAt: startAt, bookingEndAt: endAt, quantity: 3 };
    expect((await catalog.list(auth(f.buyer), query)).meta.total).toBe(0);
    const match = await catalog.list(auth(f.buyer), { ...query, quantity: 2 });
    expect(match.items.map((item) => item.asset.id)).toEqual([f.asset]);
    expect(match.facets.categoryCounts[f.category]).toBe(1);
    expect(
      (
        await catalog.list(auth(f.buyer), {
          ...query,
          bookingStartAt: new Date(+startAt + 5 * 3600000),
          quantity: 7
        })
      ).meta.total
    ).toBe(1);
  });
  it('filters exact operating sessions, coverage and compatible pricing while preserving no-date discovery', async () => {
    const query = { categoryId: f.category, bookingStartAt: startAt, bookingEndAt: endAt };
    await prisma.assetAvailability.update({
      where: { id: f.slot.id },
      data: {
        operatingHours: {
          timeZone: 'Asia/Jakarta',
          daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
          opensAt: '09:00',
          closesAt: '17:00'
        }
      }
    });
    expect((await catalog.list(auth(f.buyer), query)).meta.total).toBe(0);
    expect((await catalog.list(auth(f.buyer), { categoryId: f.category })).meta.total).toBe(1);
    expect(
      (
        await catalog.list(auth(f.buyer), {
          ...query,
          bookingStartAt: new Date('2099-10-20T02:00Z'),
          bookingEndAt: new Date('2099-10-20T10:00Z')
        })
      ).meta.total
    ).toBe(1);
    expect(
      (
        await catalog.list(auth(f.buyer), {
          ...query,
          bookingStartAt: new Date('2099-09-20T02:00Z'),
          bookingEndAt: new Date('2099-09-20T03:00Z')
        })
      ).meta.total
    ).toBe(0);
    await prisma.category.update({ where: { id: f.category }, data: { durationUnit: 'month' } });
    expect(
      (
        await catalog.list(auth(f.buyer), {
          ...query,
          bookingStartAt: new Date('2099-10-20T02:00Z'),
          bookingEndAt: new Date('2099-10-20T03:00Z')
        })
      ).meta.total
    ).toBe(0);
  });
  it('paginates and counts only bookable inventory, retaining alternate category facets', async () => {
    await book(7);
    f.extraCategories = [randomUUID()];
    await prisma.category.create({
      data: {
        id: f.extraCategories[0],
        name: 'Alternative generic pool',
        slug: f.extraCategories[0],
        durationUnit: 'hour',
        status: 'ACTIVE'
      }
    });
    const assetIds = [];
    for (const [priceAmount, categoryId] of [
      [300000, f.category],
      [400000, f.category],
      [500000, f.extraCategories[0]]
    ]) {
      const asset = await prisma.asset.create({
        data: {
          ownerId: f.seller,
          categoryId,
          name: 'Bookable alternate supply',
          assetType: 'OTHER',
          status: 'ACTIVE',
          totalQuantity: 7,
          baseLocation: 'Bandung'
        }
      });
      assetIds.push(asset.id);
      await prisma.assetAvailability.create({
        data: { assetId: asset.id, startAt, endAt, priceAmount, status: 'AVAILABLE' }
      });
    }
    const query = {
      categoryId: f.category,
      bookingStartAt: startAt,
      bookingEndAt: endAt,
      quantity: 6,
      sort: 'PRICE_ASC',
      limit: 1
    };
    const first = await catalog.list(auth(f.buyer), query);
    const second = await catalog.list(auth(f.buyer), { ...query, page: 2 });
    expect(first.items[0].asset.id).toBe(assetIds[0]);
    expect(second.items[0].asset.id).toBe(assetIds[1]);
    expect(first.meta).toEqual({ page: 1, limit: 1, total: 2, totalPages: 2 });
    expect(first.facets).toEqual({
      availableSlotCount: 2,
      verifiedListingCount: 2,
      locationCount: 1,
      categoryCounts: { [f.category]: 2, [f.extraCategories[0]]: 1 },
      // Fixture listings carry no address, so no province is counted.
      provinceCounts: {},
      listingPrices: expect.any(Array)
    });
    expect((await catalog.list(auth(f.buyer), { ...query, quantity: 8 })).meta.total).toBe(0);
    expect((await catalog.list(auth(f.buyer), { ...query, maxPrice: 350000 })).meta.total).toBe(1);
    expect((await catalog.list(auth(f.buyer), { ...query, page: 3 })).items).toEqual([]);
    expect((await catalog.list(auth(f.buyer), { categoryId: f.category })).meta.total).toBe(3);
  });
  it('supports exact discovery for legacy single-unit splits and cancellation release', async () => {
    await prisma.asset.update({ where: { id: f.asset }, data: { totalQuantity: 1 } });
    const query = { categoryId: f.category, bookingStartAt: startAt, bookingEndAt: endAt };
    expect((await catalog.list(auth(f.buyer), query)).meta.total).toBe(1);
    const booking = await book(1);
    expect((await catalog.list(auth(f.buyer), query)).meta.total).toBe(0);
    await rentals.cancel(booking.id, auth(f.buyer));
    expect((await catalog.list(auth(f.buyer), query)).meta.total).toBe(1);
  });
  it('reduces only maintained stock and shows anonymous maintenance capacity to buyers', async () => {
    const record = await maintain(2);
    await expect(book(6)).rejects.toMatchObject({ statusCode: 409 });
    const booking = await book(5);
    const calendar = await availabilityService.list(f.asset, auth(f.buyer), { view: 'calendar' });
    const supply = calendar.items.find((item) => item.id === f.slot.id);
    expect(supply.capacitySegments.find((segment) => +segment.startAt === +startAt)).toMatchObject({
      reservedQuantity: 5,
      maintenanceQuantity: 2,
      availableQuantity: 0
    });
    expect(JSON.stringify(supply)).not.toContain(record.reason);
    expect(JSON.stringify(supply)).not.toContain(record.id);
    const query = { categoryId: f.category, bookingStartAt: startAt, bookingEndAt: endAt };
    expect((await catalog.list(auth(f.buyer), query)).meta.total).toBe(0);
    await maintenance.cancel(f.asset, record.id, auth(f.seller, 'VENDOR'));
    expect((await catalog.list(auth(f.buyer), { ...query, quantity: 2 })).meta.total).toBe(1);
    expect((await rentals.getById(booking.id, auth(f.buyer))).quantity).toBe(5);
    await book(2);
  });
  it('cannot displace paid commitments or reduce stock below bookings plus maintenance', async () => {
    const booking = await book(5);
    await pay('RENTAL_ORDER', booking, 8000000);
    await expect(maintain(3)).rejects.toMatchObject({ statusCode: 409 });
    await maintain(2);
    await expect(
      assets.update(f.asset, auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), { totalQuantity: 6 })
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(prisma.asset.update({ where: { id: f.asset }, data: { totalQuantity: 6 } })).rejects.toThrow(
      'rental_inventory_capacity'
    );
    expect((await rentals.getById(booking.id, auth(f.buyer))).priceAmount).toBe(8000000);
  });
  it('creates/cancels maintenance idempotently and audits each transition once', async () => {
    const payload = maintenancePayload(2);
    const results = await Promise.all([
      maintenance.create(f.asset, auth(f.seller, 'VENDOR'), payload),
      maintenance.create(f.asset, auth(f.seller, 'VENDOR'), payload)
    ]);
    expect(results[0].id).toBe(results[1].id);
    await expect(
      maintenance.create(f.asset, auth(f.seller, 'VENDOR'), { ...payload, quantity: 3 })
    ).rejects.toMatchObject({ statusCode: 409 });
    await Promise.all(
      results.map((record) => maintenance.cancel(f.asset, record.id, auth(f.seller, 'VENDOR')))
    );
    const replay = await maintenance.create(f.asset, auth(f.seller, 'VENDOR'), payload);
    expect(replay.status).toBe('CANCELLED');
    expect(
      await prisma.auditLog.count({ where: { entityId: replay.id, action: 'INVENTORY_MAINTENANCE_CREATED' } })
    ).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { entityId: replay.id, action: 'INVENTORY_MAINTENANCE_CANCELLED' }
      })
    ).toBe(1);
    const creationAudit = await prisma.auditLog.findFirst({
      where: { entityId: replay.id, action: 'INVENTORY_MAINTENANCE_CREATED' }
    });
    expect(creationAudit.metadata.startAt).toBe(startAt.toISOString());
    expect((await maintenance.list(f.asset, auth(f.buyer2, 'ADMIN'))).meta.total).toBe(1);
    await book(7);
  });
  it('rolls back maintenance if its transactional audit cannot be persisted', async () => {
    const failedAudit = jest
      .spyOn(audit, 'create')
      .mockRejectedValueOnce(new Error('Synthetic audit failure'));
    try {
      await expect(maintain(2)).rejects.toThrow('Synthetic audit failure');
      expect(await prisma.inventoryMaintenance.count({ where: { assetId: f.asset } })).toBe(0);
    } finally {
      failedAudit.mockRestore();
    }
    await book(7);
  });
  it('serializes maintenance versus reservations at the shared database capacity boundary', async () => {
    const results = await Promise.allSettled([book(4), maintain(4)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    const records = await prisma.inventoryMaintenance.findMany({
      where: { assetId: f.asset, status: 'ACTIVE' }
    });
    const bookings = await prisma.assetAvailability.findMany({
      where: { assetId: f.asset, status: 'RESERVED' }
    });
    expect([...records, ...bookings].reduce((sum, row) => sum + row.quantity, 0)).toBe(4);
  });
  it('also rejects raw SQL maintenance races and immutable-history changes', async () => {
    const insert = () =>
      prisma.inventoryMaintenance.create({
        data: { ...maintenancePayload(4), assetId: f.asset, createdById: f.seller }
      });
    const results = await Promise.allSettled([insert(), insert()]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const record = results.find((result) => result.status === 'fulfilled').value;
    await expect(
      prisma.inventoryMaintenance.update({ where: { id: record.id }, data: { quantity: 1 } })
    ).rejects.toThrow('immutable');
    await expect(
      prisma.assetAvailability.create({
        data: { assetId: f.asset, startAt, endAt, quantity: 4, status: 'RESERVED', pooledReservation: true }
      })
    ).rejects.toThrow('rental_inventory_capacity');
    await maintenance.cancel(f.asset, record.id, auth(f.seller, 'VENDOR'));
    await expect(
      prisma.inventoryMaintenance.update({
        where: { id: record.id },
        data: { status: 'ACTIVE', cancelledAt: null, cancelledById: null }
      })
    ).rejects.toThrow('immutable');
  });
  it('allows adjacent maintenance periods without adding their counts', async () => {
    const midpoint = new Date(+startAt + 4 * 3600000);
    await maintain(5, { endAt: midpoint });
    await maintain(5, { startAt: midpoint });
    await book(2);
    await expect(book(1)).rejects.toMatchObject({ statusCode: 409 });
  });
  it('enforces maintenance for legacy one-unit booking and publishes capacity segments', async () => {
    await prisma.asset.update({ where: { id: f.asset }, data: { totalQuantity: 1 } });
    const record = await maintain(1);
    await expect(book(1)).rejects.toMatchObject({ statusCode: 409 });
    const calendar = await availabilityService.list(f.asset, auth(f.buyer), { view: 'calendar' });
    expect(calendar.items[0].capacitySegments.find((segment) => +segment.startAt === +startAt)).toMatchObject(
      {
        reservedQuantity: 0,
        maintenanceQuantity: 1,
        availableQuantity: 0
      }
    );
    expect(
      (
        await catalog.list(auth(f.buyer), {
          categoryId: f.category,
          bookingStartAt: startAt,
          bookingEndAt: endAt
        })
      ).meta.total
    ).toBe(0);
    await maintenance.cancel(f.asset, record.id, auth(f.buyer2, 'ADMIN'));
    await book(1);
  });
  it('revalidates maintenance added after reverse submission before award', async () => {
    const { auction, bid } = await offer(6);
    await maintain(2);
    await expect(auctions.selectWinner(auction.id, auth(f.buyer), bid.id)).rejects.toMatchObject({
      statusCode: 409
    });
    expect(await prisma.order.count({ where: { auctionId: auction.id } })).toBe(0);
    await expect(offer(6)).rejects.toMatchObject({ statusCode: 409 });
  });
  it('restricts management to owner or Admin, validates HTTP bodies and never trusts path/body ownership', async () => {
    await expect(maintenance.list(f.asset, auth(f.buyer))).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      maintenance.create(f.asset, auth(f.buyer2, 'VENDOR'), maintenancePayload(1))
    ).rejects.toMatchObject({ statusCode: 403 });
    const loginAs = async (id) => {
      const password = 'Synthetic-' + randomUUID() + '!7a';
      const identity = await prisma.user.update({
        where: { id },
        data: { passwordHash: await bcrypt.hash(password, 12), emailVerifiedAt: new Date() }
      });
      const login = await http(app).post('/api/v1/auth/login').send({ email: identity.email, password });
      expect(login.status).toBe(200);
      return login.body.data.tokens.accessToken;
    };
    const sellerToken = await loginAs(f.seller);
    const buyerToken = await loginAs(f.buyer);
    const url = '/api/v1/assets/' + f.asset + '/maintenance';
    expect((await http(app).get(url).auth(buyerToken, { type: 'bearer' })).status).toBe(403);
    for (const extra of [
      { quantity: 1.5 },
      { reason: 'short' },
      { clientRequestId: 'bad' },
      { ownerId: f.buyer },
      { startAt: 'bad' }
    ]) {
      const response = await http(app)
        .post(url)
        .auth(sellerToken, { type: 'bearer' })
        .send({ ...maintenancePayload(2), ...extra });
      expect(response.status).toBe(400);
    }
    const response = await http(app)
      .post(url)
      .auth(sellerToken, { type: 'bearer' })
      .send(maintenancePayload(2));
    expect(response.status).toBe(201);
    expect((await http(app).get(url).auth(sellerToken, { type: 'bearer' })).body.data.meta.total).toBe(1);
    expect(
      (
        await http(app)
          .patch(url + '/' + response.body.data.id + '/cancel')
          .auth(sellerToken, { type: 'bearer' })
          .send({})
      ).status
    ).toBe(200);
    await expect(maintain(8)).rejects.toMatchObject({ statusCode: 409 });
    await expect(maintain(1, { startAt: new Date('2000-01-01') })).rejects.toMatchObject({ statusCode: 400 });
  });
  it('counts two listings of the same physical pool as seven units rather than fourteen', async () => {
    const pool = await sharedPool();
    const booking = await book(6);
    await expect(aliasBook(2)).rejects.toMatchObject({ statusCode: 409 });
    await aliasBook(1);
    const calendar = await availabilityService.list(f.alias.id, auth(f.buyer), { view: 'calendar' });
    const supply = calendar.items.find((row) => row.id === f.aliasSlot.id);
    expect(supply.capacitySegments.find((row) => +row.startAt === +startAt)).toMatchObject({
      reservedQuantity: 7,
      availableQuantity: 0
    });
    expect(calendar.items.some((row) => row.assetId === f.asset)).toBe(false);
    expect(JSON.stringify(calendar)).not.toContain(pool.id);
    expect(JSON.stringify(calendar)).not.toContain(pool.physicalReference);
    expect((await assets.getById(f.alias.id, auth(f.buyer))).sharedInventory).toBe(true);
    await rentals.cancel(booking.id, auth(f.buyer));
    await aliasBook(6);
  });
  it('protects a single physical asset advertised in two exclusive legacy listings', async () => {
    await sharedPool(1);
    const booking = await book(1);
    await expect(aliasBook(1)).rejects.toMatchObject({ statusCode: 409 });
    const calendar = await availabilityService.list(f.alias.id, auth(f.buyer), { view: 'calendar' });
    expect(calendar.items[0].capacitySegments.some((row) => row.availableQuantity === 0)).toBe(true);
    expect(
      (
        await catalog.list(auth(f.buyer), {
          categoryId: f.category,
          bookingStartAt: startAt,
          bookingEndAt: endAt
        })
      ).meta.total
    ).toBe(0);
    await rentals.cancel(booking.id, auth(f.buyer));
    expect(
      (
        await catalog.list(auth(f.buyer), {
          categoryId: f.category,
          bookingStartAt: startAt,
          bookingEndAt: endAt
        })
      ).meta.total
    ).toBe(2);
    await aliasBook(1);
  });
  it('serializes concurrent bookings through different listing IDs', async () => {
    await sharedPool();
    const results = await Promise.allSettled([book(4), aliasBook(4)]);
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((row) => row.status === 'rejected')).toHaveLength(1);
  });
  it('shares stock between reverse award and direct booking through another listing', async () => {
    await sharedPool();
    const { auction, bid } = await offer(6);
    const results = await Promise.allSettled([
      auctions.selectWinner(auction.id, auth(f.buyer), bid.id),
      aliasBook(2)
    ]);
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((row) => row.status === 'rejected')).toHaveLength(1);
  });
  it('applies partial maintenance and exact discovery across every alias', async () => {
    await sharedPool();
    const record = await maintain(2);
    const query = { categoryId: f.category, bookingStartAt: startAt, bookingEndAt: endAt, quantity: 6 };
    expect((await catalog.list(auth(f.buyer), query)).meta.total).toBe(0);
    const result = await catalog.list(auth(f.buyer), { ...query, quantity: 5 });
    expect(result.meta.total).toBe(2);
    expect(result.items.every((row) => row.asset.sharedInventory)).toBe(true);
    await aliasBook(5);
    await expect(maintain(1)).rejects.toMatchObject({ statusCode: 409 });
    await maintenance.cancel(f.asset, record.id, auth(f.seller, 'VENDOR'));
    await book(2);
  });
  it('honors full blocking on a sibling listing without exposing that sibling as a private calendar row', async () => {
    await sharedPool();
    const blocked = await availabilityService.create(
      f.asset,
      auth(f.seller, 'VENDOR'),
      user(f.seller, 'VENDOR'),
      { startAt, endAt, status: 'BLOCKED', currency: 'IDR' }
    );
    await expect(aliasBook(1)).rejects.toMatchObject({ statusCode: 409 });
    await expect(offer()).rejects.toMatchObject({ statusCode: 409 });
    const calendar = await availabilityService.list(f.alias.id, auth(f.buyer), { view: 'calendar' });
    expect(calendar.items[0].capacitySegments.find((row) => +row.startAt === +startAt)).toMatchObject({
      reservedQuantity: 0,
      blockedQuantity: 7,
      availableQuantity: 0
    });
    expect(
      (
        await catalog.list(auth(f.buyer), {
          categoryId: f.category,
          bookingStartAt: startAt,
          bookingEndAt: endAt
        })
      ).meta.total
    ).toBe(0);
    await availabilityService.cancel(f.asset, blocked.id, auth(f.seller, 'VENDOR'));
    await aliasBook(7);
  });
  it('refuses a sibling full block that would displace another listing booking', async () => {
    await sharedPool();
    await book(1);
    await expect(
      availabilityService.create(f.alias.id, auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
        startAt,
        endAt,
        status: 'BLOCKED',
        currency: 'IDR'
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect((await prisma.assetAvailability.findUniqueOrThrow({ where: { id: f.aliasSlot.id } })).status).toBe(
      'AVAILABLE'
    );
  });
  it('synchronizes pool stock atomically without changing historical order snapshots or allowing local inflation', async () => {
    const pool = await sharedPool();
    const booking = await book(6);
    await expect(pools.update(pool.id, auth(f.seller, 'VENDOR'), { totalQuantity: 5 })).rejects.toMatchObject(
      { statusCode: 409 }
    );
    const updated = await pools.update(pool.id, auth(f.seller, 'VENDOR'), { totalQuantity: 10 });
    expect(updated.listings.map((row) => row.totalQuantity)).toEqual([10, 10]);
    await aliasBook(4);
    expect(
      (await rentals.getById(booking.id, auth(f.buyer))).specificationSnapshot.listing.totalQuantity
    ).toBe(7);
    await expect(
      assets.update(f.alias.id, auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), { totalQuantity: 20 })
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      prisma.asset.update({ where: { id: f.alias.id }, data: { totalQuantity: 20 } })
    ).rejects.toThrow('rental_inventory_capacity');
    await expect(pools.update(pool.id, auth(f.seller, 'VENDOR'), { totalQuantity: 9 })).rejects.toMatchObject(
      { statusCode: 409 }
    );
  });
  it('rejects duplicate normalized physical references and cross-owner access', async () => {
    const pool = await sharedPool();
    await expect(
      pools.create(auth(f.seller, 'VENDOR'), {
        name: 'Another title',
        physicalReference: '  ' + pool.physicalReference.toLowerCase() + '  ',
        totalQuantity: 7
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(pools.getById(pool.id, auth(f.buyer))).rejects.toMatchObject({ statusCode: 403 });
    await expect(pools.list(auth(f.buyer2, 'VENDOR'), { ownerId: f.seller })).rejects.toMatchObject({
      statusCode: 403
    });
    await expect(pools.link(pool.id, auth(f.buyer2, 'VENDOR'), f.alias.id)).rejects.toMatchObject({
      statusCode: 403
    });
    expect((await pools.getById(pool.id, auth(f.buyer2, 'ADMIN'))).listings).toHaveLength(2);
    await expect(
      pools.create(auth(f.buyer2, 'ADMIN'), {
        name: 'Missing owner',
        physicalReference: 'NO-OWNER',
        totalQuantity: 1
      })
    ).rejects.toMatchObject({ statusCode: 400 });
  });
  it('rejects remapping, owner mutation and stock mismatch at the raw database boundary', async () => {
    const pool = await sharedPool();
    await expect(
      prisma.asset.update({ where: { id: f.alias.id }, data: { inventoryPoolId: null } })
    ).rejects.toThrow('immutable');
    await expect(
      prisma.asset.update({ where: { id: f.alias.id }, data: { ownerId: f.buyer2 } })
    ).rejects.toThrow('rental_inventory_capacity');
    await expect(
      prisma.inventoryPool.update({ where: { id: pool.id }, data: { physicalReference: 'REWRITTEN-ID' } })
    ).rejects.toThrow('immutable');
    await expect(prisma.inventoryPool.delete({ where: { id: pool.id } })).rejects.toThrow();
    const second = await pools.create(auth(f.seller, 'VENDOR'), {
      physicalReference: 'OTHER-' + f.asset,
      name: 'Other physical supply',
      totalQuantity: 7
    });
    await expect(pools.link(second.id, auth(f.seller, 'VENDOR'), f.alias.id)).rejects.toMatchObject({
      statusCode: 409
    });
  });
  it('revalidates existing commitments when joining previously independent pools, rolling back unsafe links', async () => {
    const pool = await sharedPool();
    const independent = await prisma.asset.create({
      data: {
        ownerId: f.seller,
        categoryId: f.category,
        name: 'Independent supply before explicit link',
        assetType: 'OTHER',
        status: 'ACTIVE',
        totalQuantity: 7,
        baseLocation: 'Jakarta'
      }
    });
    const slot = await prisma.assetAvailability.create({
      data: { assetId: independent.id, startAt, endAt, status: 'AVAILABLE', priceAmount: 200000 }
    });
    await book(4);
    await book(4, { availabilityId: slot.id });
    await expect(pools.link(pool.id, auth(f.seller, 'VENDOR'), independent.id)).rejects.toMatchObject({
      statusCode: 409
    });
    expect(
      (await prisma.asset.findUniqueOrThrow({ where: { id: independent.id } })).inventoryPoolId
    ).toBeNull();
  });
  it('also protects concurrent raw inserts through different aliases', async () => {
    await sharedPool();
    const raw = (assetId) =>
      prisma.assetAvailability.create({
        data: { assetId, startAt, endAt, status: 'RESERVED', quantity: 4, pooledReservation: true }
      });
    const results = await Promise.allSettled([raw(f.asset), raw(f.alias.id)]);
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((row) => row.status === 'rejected')).toHaveLength(1);
  });
  it('keeps paid snapshots and receipts intact while another alias consumes the remaining supply', async () => {
    const pool = await sharedPool();
    const booking = await book(6);
    const original = await pay('RENTAL_ORDER', booking, 9600000);
    await aliasBook(1);
    await pools.update(pool.id, auth(f.seller, 'VENDOR'), { totalQuantity: 10 });
    const receipt = await payments.getReceipt('RENTAL_ORDER', booking.id, auth(f.buyer));
    expect(receipt).toEqual(original);
    expect(JSON.stringify(receipt)).not.toContain(pool.id);
    expect(JSON.stringify(receipt)).not.toContain(pool.physicalReference);
    expect((await rentals.getById(booking.id, auth(f.buyer))).quantity).toBe(6);
  });
  it('releases only an expired shared hold and preserves another alias commitment', async () => {
    await sharedPool();
    const booking = await book(6);
    const other = await aliasBook(1);
    await prisma.rentalOrder.update({
      where: { id: booking.id },
      data: { paymentExpiresAt: new Date(Date.now() - 60000) }
    });
    expect((await expirePendingRentals({ rentalIds: [booking.id] })).expired).toBe(1);
    await aliasBook(6);
    await expect(book(1)).rejects.toMatchObject({ statusCode: 409 });
    expect((await rentals.getById(other.id, auth(f.buyer2))).status).toBe('PENDING_PAYMENT');
  });
  it('keeps the stock update transactional when audit persistence fails', async () => {
    const pool = await sharedPool();
    const failed = jest
      .spyOn(audit, 'create')
      .mockRejectedValueOnce(new Error('Synthetic pool audit failure'));
    try {
      await expect(pools.update(pool.id, auth(f.seller, 'VENDOR'), { totalQuantity: 10 })).rejects.toThrow(
        'Synthetic pool audit failure'
      );
    } finally {
      failed.mockRestore();
    }
    expect((await pools.getById(pool.id, auth(f.seller, 'VENDOR'))).totalQuantity).toBe(7);
    expect(
      (await pools.getById(pool.id, auth(f.seller, 'VENDOR'))).listings.every(
        (row) => row.totalQuantity === 7
      )
    ).toBe(true);
  });
  it('rejects stock changes during an active listing lock with a retryable 409 instead of partial synchronization', async () => {
    const pool = await sharedPool();
    let release;
    let acquired;
    const ready = new Promise((resolve) => {
      acquired = resolve;
    });
    const finish = new Promise((resolve) => {
      release = resolve;
    });
    const hold = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM assets WHERE id = CAST(${f.asset} AS uuid) FOR UPDATE`;
      acquired();
      await finish;
    });
    await ready;
    try {
      await expect(
        pools.update(pool.id, auth(f.seller, 'VENDOR'), { totalQuantity: 10 })
      ).rejects.toMatchObject({ statusCode: 409 });
    } finally {
      release();
      await hold;
    }
    expect((await pools.getById(pool.id, auth(f.seller, 'VENDOR'))).totalQuantity).toBe(7);
  });
  it('enforces the new owner-only inventory routes through authenticated HTTP', async () => {
    const loginAs = async (id) => {
      const password = 'Synthetic-' + randomUUID() + '!7a';
      const identity = await prisma.user.update({
        where: { id },
        data: { passwordHash: await bcrypt.hash(password, 12), emailVerifiedAt: new Date() }
      });
      const login = await http(app).post('/api/v1/auth/login').send({ email: identity.email, password });
      expect(login.status).toBe(200);
      return login.body.data.tokens.accessToken;
    };
    const seller = await loginAs(f.seller);
    const buyer = await loginAs(f.buyer);
    const url = '/api/v1/inventory-pools';
    expect((await http(app).get(url)).status).toBe(401);
    expect((await http(app).get(url).auth(buyer, { type: 'bearer' })).status).toBe(403);
    const payload = { name: 'HTTP physical supply', physicalReference: 'HTTP-' + f.asset, totalQuantity: 7 };
    expect(
      (
        await http(app)
          .post(url)
          .auth(seller, { type: 'bearer' })
          .send({ ...payload, totalQuantity: 1.5 })
      ).status
    ).toBe(400);
    expect(
      (
        await http(app)
          .post(url)
          .auth(seller, { type: 'bearer' })
          .send({ ...payload, ownerId: f.buyer })
      ).status
    ).toBe(403);
    const created = await http(app).post(url).auth(seller, { type: 'bearer' }).send(payload);
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    expect((await http(app).post(url).auth(seller, { type: 'bearer' }).send(payload)).status).toBe(409);
    expect(
      (
        await http(app)
          .post(url + '/' + id + '/listings')
          .auth(seller, { type: 'bearer' })
          .send({ assetId: f.asset })
      ).status
    ).toBe(200);
    expect(
      (
        await http(app)
          .post(url + '/' + id + '/listings')
          .auth(seller, { type: 'bearer' })
          .send({ assetId: f.asset })
      ).status
    ).toBe(200);
    expect(await prisma.auditLog.count({ where: { entityId: id, action: 'INVENTORY_POOL_LINKED' } })).toBe(1);
    expect(
      (
        await http(app)
          .patch(url + '/' + id)
          .auth(seller, { type: 'bearer' })
          .send({ physicalReference: 'NEW' })
      ).status
    ).toBe(400);
    expect((await http(app).get(url).auth(seller, { type: 'bearer' })).body.data.meta.total).toBe(1);
  });
  it('allows safe stock reductions and Admin management but never links different owners or mismatched stock', async () => {
    const pool = await sharedPool();
    const reduced = await pools.update(pool.id, auth(f.buyer2, 'ADMIN'), {
      totalQuantity: 5,
      name: 'Reviewed shared supply'
    });
    expect(reduced.totalQuantity).toBe(5);
    expect(reduced.listingCount).toBe(2);
    expect(reduced.listingsTruncated).toBe(false);
    expect(reduced.listings.every((row) => row.totalQuantity === 5)).toBe(true);
    const wrongStock = await prisma.asset.create({
      data: {
        ownerId: f.seller,
        categoryId: f.category,
        name: 'Different number of units',
        assetType: 'OTHER',
        status: 'ACTIVE',
        totalQuantity: 4,
        baseLocation: 'Jakarta'
      }
    });
    await expect(pools.link(pool.id, auth(f.seller, 'VENDOR'), wrongStock.id)).rejects.toMatchObject({
      statusCode: 409
    });
    await expect(
      prisma.asset.update({ where: { id: wrongStock.id }, data: { inventoryPoolId: pool.id } })
    ).rejects.toThrow('rental_inventory_capacity');
    const wrongOwner = await prisma.asset.create({
      data: {
        ownerId: f.buyer2,
        categoryId: f.category,
        name: 'Another owner supply',
        assetType: 'OTHER',
        status: 'ACTIVE',
        totalQuantity: 5,
        baseLocation: 'Jakarta'
      }
    });
    await expect(pools.link(pool.id, auth(f.buyer2, 'ADMIN'), wrongOwner.id)).rejects.toMatchObject({
      statusCode: 409
    });
    await expect(
      prisma.asset.update({ where: { id: wrongOwner.id }, data: { inventoryPoolId: pool.id } })
    ).rejects.toThrow('rental_inventory_capacity');
  });
  it('preserves individual listing operating hours even when physical capacity is shared', async () => {
    await sharedPool();
    await prisma.assetAvailability.update({
      where: { id: f.aliasSlot.id },
      data: {
        operatingHours: {
          timeZone: 'Asia/Jakarta',
          daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
          opensAt: '09:00',
          closesAt: '17:00'
        }
      }
    });
    await expect(aliasBook(1)).rejects.toMatchObject({ statusCode: 409 });
    const matches = await catalog.list(auth(f.buyer), {
      categoryId: f.category,
      bookingStartAt: startAt,
      bookingEndAt: endAt
    });
    expect(matches.items.map((row) => row.asset.id)).toEqual([f.asset]);
    await book(1);
  });
  it('allows a safe existing commitment to join the same physical pool without rewriting paid data', async () => {
    const pool = await sharedPool();
    await book(4);
    const independent = await prisma.asset.create({
      data: {
        ownerId: f.seller,
        categoryId: f.category,
        name: 'Safe historical supply',
        assetType: 'OTHER',
        status: 'ACTIVE',
        totalQuantity: 7,
        baseLocation: 'Jakarta'
      }
    });
    const slot = await prisma.assetAvailability.create({
      data: { assetId: independent.id, startAt, endAt, status: 'AVAILABLE', priceAmount: 200000 }
    });
    const booking = await book(2, { availabilityId: slot.id });
    const receipt = await pay('RENTAL_ORDER', booking, 3200000);
    await pools.link(pool.id, auth(f.seller, 'VENDOR'), independent.id);
    await aliasBook(1);
    await expect(book(1)).rejects.toMatchObject({ statusCode: 409 });
    expect(await payments.getReceipt('RENTAL_ORDER', booking.id, auth(f.buyer))).toEqual(receipt);
  });
  it('rolls back a link when an existing sibling block would collide with future reservations', async () => {
    const pool = await sharedPool();
    await availabilityService.create(f.asset, auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
      startAt,
      endAt,
      status: 'BLOCKED',
      currency: 'IDR'
    });
    const independent = await prisma.asset.create({
      data: {
        ownerId: f.seller,
        categoryId: f.category,
        name: 'Already committed independent supply',
        assetType: 'OTHER',
        status: 'ACTIVE',
        totalQuantity: 7,
        baseLocation: 'Jakarta'
      }
    });
    const slot = await prisma.assetAvailability.create({
      data: { assetId: independent.id, startAt, endAt, status: 'AVAILABLE', priceAmount: 200000 }
    });
    await book(1, { availabilityId: slot.id });
    await expect(pools.link(pool.id, auth(f.seller, 'VENDOR'), independent.id)).rejects.toMatchObject({
      statusCode: 409
    });
    expect(
      (await prisma.asset.findUniqueOrThrow({ where: { id: independent.id } })).inventoryPoolId
    ).toBeNull();
  });
  it('releases an expired reverse hold to every alias while retaining direct booking capacity', async () => {
    await sharedPool();
    const { auction, bid } = await offer(6);
    const order = await award(auction, bid);
    await aliasBook(1);
    await prisma.order.update({
      where: { id: order.id },
      data: { paymentExpiresAt: new Date(Date.now() - 60000) }
    });
    expect((await expirePendingOrders({ orderIds: [order.id] })).expired).toBe(1);
    await aliasBook(6);
    await expect(book(1)).rejects.toMatchObject({ statusCode: 409 });
  });
  it('keeps shared single-unit source windows intact so stock increases can expose additional capacity', async () => {
    const pool = await sharedPool(1);
    const booking = await book(1);
    expect((await prisma.assetAvailability.findUniqueOrThrow({ where: { id: f.slot.id } })).status).toBe(
      'AVAILABLE'
    );
    expect(
      (await prisma.assetAvailability.findUniqueOrThrow({ where: { id: booking.availabilityId } }))
        .pooledReservation
    ).toBe(true);
    await pools.update(pool.id, auth(f.seller, 'VENDOR'), { totalQuantity: 2 });
    const matches = await catalog.list(auth(f.buyer), {
      categoryId: f.category,
      bookingStartAt: startAt,
      bookingEndAt: endAt
    });
    expect(matches.meta.total).toBe(2);
    await book(1);
    await expect(aliasBook(1)).rejects.toMatchObject({ statusCode: 409 });
  });
  it('also keeps a shared single-unit reverse award pooled and releases it without closing other listing sources', async () => {
    await sharedPool(1);
    const { auction, bid } = await offer(1, 1600000, { quantity: 1, maxQuantity: null });
    const order = await award(auction, bid);
    expect(
      (await prisma.assetAvailability.findUniqueOrThrow({ where: { id: order.availabilityId } }))
        .pooledReservation
    ).toBe(true);
    expect((await prisma.assetAvailability.findUniqueOrThrow({ where: { id: f.slot.id } })).status).toBe(
      'AVAILABLE'
    );
    await expect(aliasBook(1)).rejects.toMatchObject({ statusCode: 409 });
    await orders.cancel(order.id, auth(f.buyer));
    await aliasBook(1);
  });
  it('reserves preparation plus cleanup but prices only actual usage and honors both sides at adjacent endpoints', async () => {
    await buffered();
    const booking = await book(1, { endAt: minute(60) });
    expect(booking).toMatchObject({ billableUnits: 1, priceAmount: 200000 });
    expect(booking.specificationSnapshot.availability).toMatchObject({
      startAt: startAt.toISOString(),
      endAt: minute(60).toISOString(),
      bufferBeforeMinutes: 15,
      bufferAfterMinutes: 30,
      occupiedStartAt: minute(-15).toISOString(),
      occupiedEndAt: minute(90).toISOString()
    });
    expect((await prisma.assetAvailability.findUniqueOrThrow({ where: { id: f.slot.id } })).status).toBe(
      'AVAILABLE'
    );
    await expect(book(1, { startAt: minute(90), endAt: minute(150) })).rejects.toMatchObject({
      statusCode: 409
    });
    await book(1, { startAt: minute(105), endAt: minute(165) });
  });
  it('detects a conflict only in the new booking cleanup at both service and raw database boundaries', async () => {
    await buffered(0, 30);
    await book(1, { startAt: minute(60), endAt: minute(120) });
    await expect(book(1, { endAt: minute(60) })).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      prisma.assetAvailability.create({
        data: {
          assetId: f.asset,
          startAt,
          endAt: minute(60),
          status: 'RESERVED',
          pooledReservation: true,
          quantity: 1
        }
      })
    ).rejects.toThrow('rental_inventory_capacity');
  });
  it('does not erase saved cleanup or rewrite a receipt when Seller sets new buffers to zero', async () => {
    await buffered();
    const booking = await book(1, { endAt: minute(60) });
    const receipt = await pay('RENTAL_ORDER', booking, 200000);
    await assets.update(f.asset, auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0
    });
    await expect(book(1, { startAt: minute(75), endAt: minute(135) })).rejects.toMatchObject({
      statusCode: 409
    });
    const matches = await catalog.list(auth(f.buyer), {
      categoryId: f.category,
      bookingStartAt: minute(75),
      bookingEndAt: minute(135)
    });
    expect(matches.meta.total).toBe(0);
    const calendar = await availabilityService.list(f.asset, auth(f.buyer), { view: 'calendar' });
    expect(
      calendar.items
        .find((row) => row.id === f.slot.id)
        .capacitySegments.some((row) => +row.startAt === +minute(-15) && row.availableQuantity === 0)
    ).toBe(true);
    expect(await payments.getReceipt('RENTAL_ORDER', booking.id, auth(f.buyer))).toEqual(receipt);
    await expect(
      prisma.assetAvailability.update({
        where: { id: booking.availabilityId },
        data: { bufferAfterMinutes: 0 }
      })
    ).rejects.toThrow('immutable');
    await book(1, { startAt: minute(90), endAt: minute(150) });
  });
  it('applies buffer capacity to maintenance and exposes the expanded inventory timeline outside source hours', async () => {
    await buffered(15, 30, 7);
    await book(5, { endAt: minute(60) });
    await expect(maintain(3, { startAt: minute(75), endAt: minute(80) })).rejects.toMatchObject({
      statusCode: 409
    });
    await maintain(2, { startAt: minute(75), endAt: minute(80) });
    await expect(book(1, { startAt: minute(90), endAt: minute(150) })).rejects.toMatchObject({
      statusCode: 409
    });
    const calendar = await availabilityService.list(f.asset, auth(f.buyer), { view: 'calendar' });
    const source = calendar.items.find((row) => row.id === f.slot.id);
    expect(source).toMatchObject({ bufferBeforeMinutes: 15, bufferAfterMinutes: 30 });
    expect(+source.inventorySegments[0].startAt).toBe(+f.slot.startAt - 15 * 60000);
    expect(+source.inventorySegments.at(-1).endAt).toBe(+f.slot.endAt + 30 * 60000);
    expect(JSON.stringify(source)).not.toContain('Synthetic scheduled inspection');
    await book(7, { startAt: minute(105), endAt: minute(165) });
  });
  it('checks shared sibling buffers even when the selected listing has zero buffer', async () => {
    await sharedPool();
    await assets.update(f.asset, auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
      bufferAfterMinutes: 30
    });
    await book(6, { endAt: minute(60) });
    await expect(aliasBook(2, { startAt: minute(60), endAt: minute(120) })).rejects.toMatchObject({
      statusCode: 409
    });
    expect(
      (
        await catalog.list(auth(f.buyer), {
          categoryId: f.category,
          quantity: 2,
          bookingStartAt: minute(60),
          bookingEndAt: minute(120)
        })
      ).meta.total
    ).toBe(0);
    await aliasBook(7, { startAt: minute(90), endAt: minute(150) });
  });
  it('allows calendar-minute preparation outside opening hours but never extends actual usage beyond them', async () => {
    await buffered(30, 30);
    const opens = new Date('2099-10-20T02:00Z');
    const closes = new Date('2099-10-20T10:00Z');
    await prisma.assetAvailability.update({
      where: { id: f.slot.id },
      data: {
        startAt: opens,
        endAt: closes,
        operatingHours: {
          timeZone: 'Asia/Jakarta',
          daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
          opensAt: '09:00',
          closesAt: '17:00'
        }
      }
    });
    const booking = await book(1, { startAt: opens, endAt: new Date(+opens + 3600000) });
    expect(booking.specificationSnapshot.availability.occupiedStartAt).toBe('2099-10-20T01:30:00.000Z');
    expect(booking.priceAmount).toBe(200000);
    await book(1, { startAt: new Date(+closes - 3600000), endAt: closes });
    await expect(book(1, { startAt: closes, endAt: new Date(+closes + 3600000) })).rejects.toMatchObject({
      statusCode: 409
    });
  });
  it('rejects a future usage whose preparation has already passed and filters it from exact discovery', async () => {
    await buffered(15, 0);
    const now = Date.now();
    await prisma.assetAvailability.update({
      where: { id: f.slot.id },
      data: { startAt: new Date(now), endAt: new Date(now + 3600000) }
    });
    const begins = new Date(now + 300000);
    const ends = new Date(now + 600000);
    await expect(book(1, { startAt: begins, endAt: ends })).rejects.toMatchObject({ statusCode: 409 });
    expect(
      (
        await catalog.list(auth(f.buyer), {
          categoryId: f.category,
          bookingStartAt: begins,
          bookingEndAt: ends
        })
      ).meta.total
    ).toBe(0);
  });
  it('preserves reverse fixed totals while reserving padded physical capacity on award', async () => {
    await buffered(15, 30, 7);
    const { auction, bid } = await offer(6);
    const order = await award(auction, bid);
    expect(order.amount).toBe(8000000);
    expect(order.specificationSnapshot.availability).toMatchObject({
      bufferBeforeMinutes: 15,
      bufferAfterMinutes: 30,
      occupiedStartAt: minute(-15).toISOString(),
      occupiedEndAt: new Date(+endAt + 30 * 60000).toISOString()
    });
    await expect(book(2, { startAt: endAt, endAt: new Date(+endAt + 3600000) })).rejects.toMatchObject({
      statusCode: 409
    });
    await pay('AUCTION_ORDER', order, 8000000);
  });
  it.each(['DIRECT', 'REVERSE'])(
    'bounds the %s payment hold by preparation start, not usage start',
    async (flow) => {
      await buffered(15, 0);
      const now = Date.now();
      const begins = new Date(now + 20 * 60000);
      const ends = new Date(now + 30 * 60000);
      await prisma.assetAvailability.update({
        where: { id: f.slot.id },
        data: { startAt: new Date(now), endAt: new Date(now + 3600000) }
      });
      let order;
      if (flow === 'DIRECT') {
        order = await book(1, { startAt: begins, endAt: ends });
      } else {
        const { auction, bid } = await offer(
          1,
          200000,
          { quantity: 1, maxQuantity: null, startAt: begins, endAt: ends },
          { endAt: new Date(now + 2 * 60000) }
        );
        order = await award(auction, bid);
      }
      expect(+new Date(order.paymentExpiresAt)).toBe(+begins - 15 * 60000);
      expect(order.specificationSnapshot.availability.occupiedStartAt).toBe(
        new Date(+begins - 15 * 60000).toISOString()
      );
    }
  );
  it.each(['DIRECT', 'REVERSE'])(
    'keeps the %s zero-buffer deadline based on selected usage, never the earlier source opening',
    async (flow) => {
      await buffered(0, 0);
      const now = Date.now();
      const begins = new Date(now + 7200000);
      const ends = new Date(now + 10800000);
      await prisma.assetAvailability.update({
        where: { id: f.slot.id },
        data: { startAt: new Date(now - 86400000), endAt: new Date(now + 86400000) }
      });
      let order;
      if (flow === 'DIRECT') {
        order = await book(1, { startAt: begins, endAt: ends });
      } else {
        const { auction, bid } = await offer(1, 200000, {
          quantity: 1,
          maxQuantity: null,
          startAt: begins,
          endAt: ends
        });
        order = await award(auction, bid);
      }
      expect(+new Date(order.paymentExpiresAt)).toBeGreaterThan(now);
      expect(+new Date(order.paymentExpiresAt)).toBeLessThanOrEqual(+begins);
      expect(order.specificationSnapshot.availability.bufferBeforeMinutes).toBeUndefined();
      await pay(flow === 'DIRECT' ? 'RENTAL_ORDER' : 'AUCTION_ORDER', order, 200000);
    }
  );
  it.each(['DIRECT', 'REVERSE'])('releases only the cancelled %s operational commitment', async (flow) => {
    await buffered(15, 30, 2);
    await book(1, { endAt: minute(60) }, f.buyer2);
    let order;
    if (flow === 'DIRECT') {
      order = await book(1, { endAt: minute(60) });
      await rentals.cancel(order.id, auth(f.buyer));
    } else {
      const { auction, bid } = await offer(1, 200000, {
        quantity: 1,
        maxQuantity: null,
        endAt: minute(60)
      });
      order = await award(auction, bid);
      await orders.cancel(order.id, auth(f.buyer));
    }
    const released = await prisma.assetAvailability.findUniqueOrThrow({
      where: { id: order.availabilityId }
    });
    expect(released).toMatchObject({ status: 'CANCELLED', bufferBeforeMinutes: 15, bufferAfterMinutes: 30 });
    await book(1, { startAt: minute(90), endAt: minute(150) });
    await expect(book(1, { startAt: minute(90), endAt: minute(150) })).rejects.toMatchObject({
      statusCode: 409
    });
  });
  it('serializes concurrent purchases whose usage is disjoint but padded occupancy exceeds stock', async () => {
    await buffered(0, 30, 7);
    const outcomes = await Promise.allSettled([
      book(4, { endAt: minute(60) }),
      book(4, { startAt: minute(60), endAt: minute(120) }, f.buyer2)
    ]);
    expect(outcomes.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((row) => row.status === 'rejected')).toHaveLength(1);
    expect(outcomes.find((row) => row.status === 'rejected').reason).toMatchObject({ statusCode: 409 });
    expect(await prisma.rentalOrder.count({ where: { assetId: f.asset } })).toBe(1);
  });
  it('counts cleanup still in progress even when usage has ended, including stock reduction', async () => {
    await buffered(0, 30, 2);
    const now = Date.now();
    await prisma.assetAvailability.update({
      where: { id: f.slot.id },
      data: { startAt: new Date(now - 7200000), endAt: new Date(now + 7200000) }
    });
    await prisma.assetAvailability.create({
      data: {
        assetId: f.asset,
        startAt: new Date(now - 3600000),
        endAt: new Date(now - 300000),
        status: 'RESERVED',
        pooledReservation: true,
        quantity: 2
      }
    });
    await assets.update(f.asset, auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
      bufferAfterMinutes: 0
    });
    expect(
      (
        await catalog.list(auth(f.buyer), {
          categoryId: f.category,
          bookingStartAt: new Date(now + 60000),
          bookingEndAt: new Date(now + 600000)
        })
      ).meta.total
    ).toBe(0);
    await expect(
      assets.update(f.asset, auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), { totalQuantity: 1 })
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(prisma.asset.update({ where: { id: f.asset }, data: { totalQuantity: 1 } })).rejects.toThrow(
      'rental_inventory_capacity'
    );
  });
  describe('varying reverse demand', () => {
    const createRequest = (extra = {}) =>
      serviceRequests.create(auth(f.buyer), user(f.buyer), {
        categoryId: f.category,
        requestType: 'OTHER',
        title: 'Event with phased unit requirements',
        startAt,
        endAt,
        quantityPeriods: demand(),
        ...extra
      });
    it('creates, reads and patches canonical periods through the real request service', async () => {
      const request = await createRequest();
      expect(request).toMatchObject({ quantity: 4, quantityPeriods: demand(), maxQuantity: null });
      expect((await serviceRequests.getById(request.id, auth(f.buyer))).quantityPeriods).toEqual(demand());
      const updated = await serviceRequests.update(request.id, auth(f.buyer), user(f.buyer), {
        title: 'Renamed phased event'
      });
      expect(updated.quantityPeriods).toEqual(demand());
      await expect(
        serviceRequests.update(request.id, auth(f.buyer), user(f.buyer), { endAt: minute(481) })
      ).rejects.toMatchObject({ statusCode: 400 });
      expect((await serviceRequests.getById(request.id, auth(f.buyer))).endAt).toEqual(endAt);
      const cleared = await serviceRequests.update(request.id, auth(f.buyer), user(f.buyer), {
        quantityPeriods: null,
        quantity: 3
      });
      expect(cleared.quantity).toBe(3);
      expect(cleared.quantityPeriods).toBeUndefined();
    });
    it('validates the actual authenticated HTTP body and prevents another Buyer editing the timeline', async () => {
      const password = 'Local-Periods-Test-2099!';
      const buyer = await prisma.user.update({
        where: { id: f.buyer },
        data: { passwordHash: await bcrypt.hash(password, 12), emailVerifiedAt: new Date() }
      });
      const login = await http(app).post('/api/v1/auth/login').send({ email: buyer.email, password });
      expect(login.status).toBe(200);
      const token = login.body.data.tokens.accessToken;
      const body = {
        categoryId: f.category,
        requestType: 'OTHER',
        title: 'Phased event via HTTP',
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        status: 'OPEN',
        quantityPeriods: demand()
      };
      const invalid = await http(app)
        .post('/api/v1/service-requests')
        .auth(token, { type: 'bearer' })
        .send({ ...body, quantityPeriods: [period(0, 120, 2), period(121, 480, 4)] });
      expect(invalid.status).toBe(400);
      expect(await prisma.serviceRequest.count({ where: { buyerId: f.buyer } })).toBe(0);
      const created = await http(app)
        .post('/api/v1/service-requests')
        .auth(token, { type: 'bearer' })
        .send(body);
      expect(created.status).toBe(201);
      expect(created.body.data).toMatchObject({ quantity: 4, quantityPeriods: demand() });
      await expect(
        serviceRequests.update(created.body.data.id, auth(f.buyer2), user(f.buyer2), {
          quantityPeriods: null
        })
      ).rejects.toMatchObject({ statusCode: 403 });
      const unchanged = await http(app)
        .get('/api/v1/service-requests/' + created.body.data.id)
        .auth(token, { type: 'bearer' });
      expect(unchanged.body.data.quantityPeriods).toEqual(demand());
    });
    it.each([
      { quantity: 3 },
      { maxQuantity: 5 },
      { quantityPeriods: [period(0, 119, 2), period(120, 480, 4)] },
      { quantityPeriods: [period(0, 121, 2), period(120, 480, 4)] }
    ])('rejects an invalid request without leaving a row: %j', async (extra) => {
      await expect(createRequest(extra)).rejects.toMatchObject({ statusCode: 400 });
      expect(await prisma.serviceRequest.count({ where: { buyerId: f.buyer } })).toBe(0);
    });
    it('freezes all periods, charges the single fixed package and exposes exact low/high availability', async () => {
      const { auction, bid, request } = await phasedOffer();
      expect(bid.quantityPeriods).toEqual(demand());
      expect(bid.offerSnapshot).toMatchObject({
        quantityPeriods: demand(),
        requestedQuantityPeriods: demand()
      });
      const order = await award(auction, bid);
      expect(order).toMatchObject({ quantity: 4, amount: 1200000 });
      expect(order.specificationSnapshot.request.quantityPeriods).toEqual(demand());
      expect(order.specificationSnapshot.availability.quantityPeriods).toEqual(demand());
      const receipt = await pay('AUCTION_ORDER', order, 1200000);
      expect(JSON.stringify(receipt)).toContain('quantityPeriods');
      expect(receipt.transaction.pricing.quantityPeriods).toEqual(demand());
      expect(order.availability.quantityPeriods).toEqual(demand());
      expect(order.winningBid.quantityPeriods).toEqual(demand());
      await expect(orders.acknowledge(order.id, auth(f.buyer))).rejects.toMatchObject({ statusCode: 403 });
      const acknowledged = await orders.acknowledge(order.id, auth(f.seller, 'VENDOR'));
      expect(acknowledged.sellerAcknowledgedAt).not.toBeNull();
      const replay = await orders.acknowledge(order.id, auth(f.seller, 'VENDOR'));
      expect(replay.sellerAcknowledgedAt).toEqual(acknowledged.sellerAcknowledgedAt);
      await expect(
        orders.complete(order.id, auth(f.seller, 'VENDOR'), {
          completionNote: 'Synthetic completion attempt before the agreed schedule.'
        })
      ).rejects.toMatchObject({
        statusCode: 409
      });
      expect((await orders.getById(order.id, auth(f.buyer))).status).toBe('CONFIRMED');
      await prisma.serviceRequest.update({
        where: { id: request.id },
        data: { quantityPeriods: [period(0, 120, 3), ...demand().slice(1)] }
      });
      expect(await payments.getReceipt('AUCTION_ORDER', order.id, auth(f.buyer))).toEqual(receipt);
      await book(5, { endAt: minute(120) }, f.buyer2);
      await expect(book(4, { startAt: minute(120), endAt: minute(360) }, f.buyer2)).rejects.toMatchObject({
        statusCode: 409
      });
      await book(3, { startAt: minute(120), endAt: minute(360) }, f.buyer2);
      await book(5, { startAt: minute(360) }, f.buyer2);
    });
    it('does not reject a valid varying offer merely because peak quantity would not fit for the whole interval', async () => {
      await book(5, { endAt: minute(120) }, f.buyer2);
      const { auction, bid } = await phasedOffer();
      await award(auction, bid);
      await expect(book(1, { endAt: minute(120) })).rejects.toMatchObject({ statusCode: 409 });
    });
    it('catches a middle shortage at award and rolls all award state back', async () => {
      const { auction, bid } = await phasedOffer();
      await book(4, { startAt: minute(240), endAt: minute(300) }, f.buyer2);
      await expect(award(auction, bid)).rejects.toMatchObject({ statusCode: 409 });
      expect((await prisma.auction.findUniqueOrThrow({ where: { id: auction.id } })).status).toBe('OPEN');
      expect((await prisma.bid.findUniqueOrThrow({ where: { id: bid.id } })).status).toBe('ACTIVE');
      expect(await prisma.order.count({ where: { auctionId: auction.id } })).toBe(0);
    });
    it('keeps a withdrawn phased bid as history without holding capacity or allowing an award', async () => {
      const { auction, bid } = await phasedOffer();
      const withdrawn = await bids.withdraw(bid.id, auth(f.seller, 'VENDOR'));
      expect(withdrawn).toMatchObject({ status: 'WITHDRAWN', quantityPeriods: demand() });
      await expect(award(auction, bid)).rejects.toMatchObject({ statusCode: 409 });
      expect(await prisma.order.count({ where: { auctionId: auction.id } })).toBe(0);
      await book(7);
    });
    it('revalidates frozen demand instead of silently accepting a changed request', async () => {
      const { auction, bid, request } = await phasedOffer();
      await prisma.serviceRequest.update({
        where: { id: request.id },
        data: { quantityPeriods: [period(0, 120, 3), ...demand().slice(1)] }
      });
      await expect(award(auction, bid)).rejects.toMatchObject({ statusCode: 409 });
      expect(await prisma.order.count({ where: { auctionId: auction.id } })).toBe(0);
    });
    it('shifts offered periods with an alternative interval and rejects a changed duration before creating a bid', async () => {
      const { auction } = await phasedOffer();
      const shifted = await bids.create(auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
        auctionId: auction.id,
        assetId: f.asset,
        amount: 1100000,
        offeredStartAt: minute(60),
        offeredEndAt: minute(540)
      });
      expect(shifted.quantity).toBe(4);
      expect(shifted.quantityPeriods).toEqual([period(60, 180, 2), period(180, 420, 4), period(420, 540, 2)]);
      await expect(
        bids.create(auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
          auctionId: auction.id,
          assetId: f.asset,
          amount: 1000000,
          offeredStartAt: minute(60),
          offeredEndAt: minute(541)
        })
      ).rejects.toMatchObject({ statusCode: 400 });
      const order = await award(auction, shifted);
      expect(order.specificationSnapshot.availability.quantityPeriods).toEqual(shifted.quantityPeriods);
    });
    it('shows actual remaining quantities in catalog/calendar and respects shared aliases', async () => {
      await sharedPool();
      const { auction, bid } = await phasedOffer();
      await award(auction, bid);
      const search = (from, to, quantity) =>
        catalog.list(auth(f.buyer2), {
          categoryId: f.category,
          bookingStartAt: minute(from),
          bookingEndAt: minute(to),
          quantity
        });
      expect((await search(0, 120, 5)).meta.total).toBe(2);
      expect((await search(120, 360, 4)).meta.total).toBe(0);
      expect((await search(120, 360, 3)).meta.total).toBe(2);
      const calendar = await availabilityService.list(f.alias.id, auth(f.buyer2), { view: 'calendar' });
      const segments = calendar.items.find((row) => row.id === f.aliasSlot.id).capacitySegments;
      expect(segments.find((s) => +s.startAt === +startAt).availableQuantity).toBe(5);
      expect(segments.find((s) => +s.startAt === +minute(120)).availableQuantity).toBe(3);
      expect(JSON.stringify(calendar)).not.toContain(bid.id);
      await aliasBook(5, { endAt: minute(120) });
      await expect(aliasBook(4, { startAt: minute(120), endAt: minute(360) })).rejects.toMatchObject({
        statusCode: 409
      });
    });
    it('checks maintenance against actual demand per period at the database boundary', async () => {
      const { auction, bid } = await phasedOffer();
      await award(auction, bid);
      await maintain(5, { endAt: minute(120) });
      await expect(maintain(4, { startAt: minute(120), endAt: minute(360) })).rejects.toMatchObject({
        statusCode: 409
      });
      await maintain(3, { startAt: minute(120), endAt: minute(360) });
      await expect(
        prisma.asset.update({ where: { id: f.asset }, data: { totalQuantity: 6 } })
      ).rejects.toThrow('rental_inventory_capacity');
    });
    it.each(['CANCEL', 'EXPIRE'])(
      'releases all periods on %s without releasing a separate direct booking',
      async (mode) => {
        const { auction, bid } = await phasedOffer();
        const order = await award(auction, bid);
        await book(3, {}, f.buyer2);
        if (mode === 'CANCEL') await orders.cancel(order.id, auth(f.buyer));
        else {
          await prisma.order.update({
            where: { id: order.id },
            data: { paymentExpiresAt: new Date(Date.now() - 60000) }
          });
          expect((await expirePendingOrders({ orderIds: [order.id] })).expired).toBe(1);
        }
        await book(4);
        await expect(book(1)).rejects.toMatchObject({ statusCode: 409 });
      }
    );
    it('freezes the saved period structure and rejects invalid raw database shapes', async () => {
      const { auction, bid } = await phasedOffer();
      const order = await award(auction, bid);
      await expect(
        prisma.bid.update({ where: { id: bid.id }, data: { quantityPeriods: [period(0, 480, 4)] } })
      ).rejects.toThrow('immutable');
      await expect(
        prisma.assetAvailability.update({
          where: { id: order.availabilityId },
          data: { quantityPeriods: [period(0, 480, 4)] }
        })
      ).rejects.toThrow('immutable');
      await expect(
        prisma.assetAvailability.create({
          data: {
            assetId: f.asset,
            startAt,
            endAt,
            status: 'RESERVED',
            quantity: 4,
            pooledReservation: true,
            quantityPeriods: [period(0, 120, 2), period(121, 480, 4)]
          }
        })
      ).rejects.toThrow('quantity_periods_valid');
    });
    it('rejects raw reservations that exceed capacity only during the high-demand period', async () => {
      const { auction, bid } = await phasedOffer();
      await award(auction, bid);
      await expect(
        prisma.assetAvailability.create({
          data: {
            assetId: f.asset,
            status: 'RESERVED',
            startAt: minute(120),
            endAt: minute(360),
            quantity: 4,
            pooledReservation: true
          }
        })
      ).rejects.toThrow('rental_inventory_capacity');
      await prisma.assetAvailability.create({
        data: {
          assetId: f.asset,
          status: 'RESERVED',
          startAt,
          endAt: minute(120),
          quantity: 5,
          pooledReservation: true
        }
      });
    });
    it('does not permit retrofitting a flat reservation or bid into a smaller-demand timeline', async () => {
      const direct = await book(4);
      await expect(
        prisma.assetAvailability.update({
          where: { id: direct.availabilityId },
          data: { quantityPeriods: demand() }
        })
      ).rejects.toThrow('immutable');
      const { bid } = await offer(3, 1000000, { quantity: 3, maxQuantity: null });
      await expect(
        prisma.bid.update({
          where: { id: bid.id },
          data: { quantityPeriods: [period(0, 120, 1), period(120, 480, 3)] }
        })
      ).rejects.toThrow('immutable');
      expect(
        (await prisma.assetAvailability.findUniqueOrThrow({ where: { id: direct.availabilityId } }))
          .quantityPeriods
      ).toBeNull();
    });
    it('pads continuous layers once, including additional-unit preparation and cleanup inside the usage interval', async () => {
      await buffered(15, 30, 7);
      const { auction, bid } = await phasedOffer();
      const order = await award(auction, bid);
      expect(order.amount).toBe(1200000);
      await maintain(5, { startAt, endAt: minute(105) });
      await expect(maintain(4, { startAt: minute(105), endAt: minute(120) })).rejects.toMatchObject({
        statusCode: 409
      });
      await expect(maintain(4, { startAt: minute(360), endAt: minute(390) })).rejects.toMatchObject({
        statusCode: 409
      });
      await maintain(5, { startAt: minute(390), endAt });
    });
    it('rejects a timeline whose extra-unit cleanup overlaps a later arrival beyond physical stock', async () => {
      await buffered(0, 45, 3);
      await expect(
        offer(3, 500000, {
          quantity: 3,
          maxQuantity: null,
          endAt: minute(150),
          quantityPeriods: [period(0, 60, 3), period(60, 90, 1), period(90, 150, 3)]
        })
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(await prisma.bid.count({ where: { bidderId: f.seller } })).toBe(0);
    });
    it('serializes varying reverse award against a direct middle-period purchase', async () => {
      const { auction, bid } = await phasedOffer();
      const outcomes = await Promise.allSettled([
        award(auction, bid),
        book(4, { startAt: minute(120), endAt: minute(360) }, f.buyer2)
      ]);
      expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
      expect(outcomes.find((o) => o.status === 'rejected').reason).toMatchObject({ statusCode: 409 });
    });
    it('keeps PostgreSQL and JavaScript layer expansion identical across a deterministic case matrix', async () => {
      const cases = [
        demand(),
        [period(0, 120, 1), period(120, 240, 3), period(240, 360, 1), period(360, 480, 3)]
      ];
      for (let i = 0; i < 12; i++)
        cases.push(
          Array.from({ length: 8 }, (_, j) => period(j * 60, (j + 1) * 60, 1 + ((i * 7 + j * j + j) % 7)))
        );
      for (const periods of cases) {
        for (const [before, after] of [
          [0, 0],
          [15, 90]
        ]) {
          const actual =
            await prisma.$queryRaw`SELECT start_at AS "startAt", end_at AS "endAt", quantity FROM rental_period_runs(CAST(${JSON.stringify(periods)} AS jsonb), CAST(${startAt} AS timestamp), CAST(${endAt} AS timestamp), 7, CAST(${before} AS integer), CAST(${after} AS integer))`;
          expect(actual).toEqual(periodRuns(periods, before, after));
        }
      }
    });
  });
});
