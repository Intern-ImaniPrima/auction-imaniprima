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
const { Prisma } = require('@prisma/client');
const fs = require('node:fs');
const path = require('node:path');
const legacyMigration = fs.readFileSync(
  path.join(
    __dirname,
    '../prisma/migrations/20261110143000_legacy_reverse_supply_conservative_release/migration.sql'
  ),
  'utf8'
);
const rentals = require('../src/modules/rentals/rental.service');
const { assignFixtureRoles } = require('./support/fixture-roles');
const auctions = require('../src/modules/auctions/auction.service');
const bids = require('../src/modules/bids/bid.service');
const orders = require('../src/modules/orders/order.service');
const { expirePendingOrders } = require('../src/modules/orders/order-expiration.service');
const changes = require('../src/modules/orders/order-change.service');
const payments = require('../src/modules/payments/payment.service');
const wallets = require('../src/modules/wallets/wallet.service');
const { serializeAvailability } = require('../src/modules/availabilities/availability.serializer');
const at = (hour) => new Date(`2099-11-20T${String(hour).padStart(2, '0')}:00:00Z`);
let f;
const auth = (userId, role = 'BUYER') => ({ userId, roles: [role] });
const actor = (id, role = 'BUYER') => ({ id, roles: [role], verificationStatus: 'VERIFIED' });

async function publish(start, end, extra = {}) {
  return prisma.assetAvailability.create({
    data: {
      assetId: f.asset,
      status: 'AVAILABLE',
      startAt: at(start),
      endAt: at(end),
      currency: 'IDR',
      priceAmount: '150000.25',
      ...extra
    }
  });
}
async function award(quantity = 1) {
  const request = await prisma.serviceRequest.create({
    data: {
      buyerId: f.buyer,
      categoryId: f.category,
      requestType: 'OTHER',
      title: 'Private reverse commitment',
      startAt: at(2),
      endAt: at(5),
      maxBudget: 600000,
      quantity,
      status: 'ON_AUCTION'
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
      startingPrice: 600000
    }
  });
  const bid = await bids.create(auth(f.seller, 'VENDOR'), actor(f.seller, 'VENDOR'), {
    auctionId: auction.id,
    assetId: f.asset,
    amount: 300000,
    quantity
  });
  const selected = await auctions.selectWinner(auction.id, auth(f.buyer), bid.id);
  return prisma.order.findUniqueOrThrow({ where: { id: selected.order.id } });
}
async function supply() {
  return prisma.assetAvailability.findMany({
    where: { assetId: f.asset, status: 'AVAILABLE' },
    orderBy: { startAt: 'asc' }
  });
}

beforeEach(async () => {
  f = { buyer: randomUUID(), seller: randomUUID(), category: randomUUID(), asset: randomUUID() };
  await prisma.user.createMany({
    data: [f.buyer, f.seller].map((id) => ({
      id,
      name: 'Supply regression identity',
      email: `${id}@example.test`,
      passwordHash: 'integration-only',
      status: 'ACTIVE',
      verificationStatus: 'VERIFIED'
    }))
  });
  await assignFixtureRoles(prisma, [
    [f.buyer, 'BUYER'],
    [f.seller, 'VENDOR']
  ]);
  await prisma.category.create({
    data: { id: f.category, name: 'Generic supply', slug: f.category, durationUnit: 'hour' }
  });
  await prisma.asset.create({
    data: {
      id: f.asset,
      ownerId: f.seller,
      categoryId: f.category,
      name: 'Generic resource',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Jakarta',
      metadata: { rentalPricing: { unitPriceAmount: 150000, currency: 'IDR' } }
    }
  });
});
afterEach(async () => {
  const ids = [f.buyer, f.seller];
  await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
  await prisma.orderChangeRequest.deleteMany({ where: { order: { buyerId: f.buyer } } });
  await prisma.walletTransaction.deleteMany({ where: { userId: { in: ids } } });
  await prisma.idempotencyRecord.deleteMany({ where: { userId: { in: ids } } });
  await prisma.payment.deleteMany({ where: { payerId: f.buyer } });
  await prisma.orderTimelineEvent.deleteMany({ where: { order: { buyerId: f.buyer } } });
  await prisma.order.deleteMany({ where: { buyerId: f.buyer } });
  await prisma.bid.deleteMany({ where: { bidderId: f.seller } });
  await prisma.auction.deleteMany({ where: { creatorId: f.buyer } });
  await prisma.serviceRequest.deleteMany({ where: { buyerId: f.buyer } });
  const availabilityIds = (
    await prisma.assetAvailability.findMany({ where: { assetId: f.asset }, select: { id: true } })
  ).map((row) => row.id);
  await prisma.auditLog.deleteMany({
    where: { entityId: { in: availabilityIds }, action: 'LEGACY_REVERSE_SUPPLY_CONSERVATIVE_RELEASE' }
  });
  await prisma.rentalOrder.deleteMany({ where: { buyerId: f.buyer } });
  await prisma.asset.deleteMany({ where: { id: f.asset } });
  await prisma.category.deleteMany({ where: { id: f.category } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
});
afterAll(async () => prisma.$disconnect());

it('marks an unknown legacy Reverse hold once, audits it, and does not reopen after cancellation', async () => {
  const order = await award();
  await prisma.assetAvailability.update({
    where: { id: order.availabilityId },
    data: { supplySnapshot: Prisma.DbNull }
  });
  await prisma.$executeRawUnsafe(legacyMigration);
  await prisma.$executeRawUnsafe(legacyMigration);
  expect(
    await prisma.auditLog.count({
      where: { entityId: order.availabilityId, action: 'LEGACY_REVERSE_SUPPLY_CONSERVATIVE_RELEASE' }
    })
  ).toBe(1);
  expect(await prisma.order.findUnique({ where: { id: order.id } })).toEqual(order);
  await orders.cancel(order.id, auth(f.buyer));
  expect(await supply()).toEqual([]);
});

it('does not mistake a cancelled historical Reverse reference for the current Direct hold', async () => {
  await publish(1, 6);
  const previous = await award();
  await orders.cancel(previous.id, auth(f.buyer));
  const [window] = await supply();
  const direct = await rentals.create(auth(f.buyer), actor(f.buyer), {
    availabilityId: window.id,
    startAt: at(2),
    endAt: at(5),
    quantity: 1
  });
  const held = await prisma.rentalOrder.findUniqueOrThrow({ where: { id: direct.id } });
  // A historical reference may remain on a reused calendar row; it is not a live Reverse award.
  await prisma.order.update({ where: { id: previous.id }, data: { availabilityId: held.availabilityId } });
  await prisma.$executeRawUnsafe(legacyMigration);
  expect(
    (await prisma.assetAvailability.findUnique({ where: { id: held.availabilityId } })).supplySnapshot
  ).toBeNull();
  expect(
    await prisma.auditLog.count({
      where: { entityId: held.availabilityId, action: 'LEGACY_REVERSE_SUPPLY_CONSERVATIVE_RELEASE' }
    })
  ).toBe(0);
  await rentals.cancel(direct.id, auth(f.buyer));
  const restored = await supply();
  expect(restored).toHaveLength(1);
  expect(restored[0]).toMatchObject({ startAt: at(1), endAt: at(6) });
});

it('preserves a paid legacy receipt and amount while its unknown hold gets conservative provenance', async () => {
  const order = await award();
  await wallets.topUp(auth(f.buyer), { amount: 1000000, currency: 'IDR' }, randomUUID());
  await payments.create(
    auth(f.buyer),
    actor(f.buyer),
    { targetType: 'AUCTION_ORDER', targetId: order.id },
    randomUUID()
  );
  const before = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  const receipt = await prisma.payment.findFirstOrThrow({ where: { orderId: order.id } });
  await prisma.assetAvailability.update({
    where: { id: order.availabilityId },
    data: { supplySnapshot: Prisma.DbNull }
  });
  await prisma.$executeRawUnsafe(legacyMigration);
  expect(await prisma.order.findUnique({ where: { id: order.id } })).toEqual(before);
  expect(await prisma.payment.findUnique({ where: { id: receipt.id } })).toEqual(receipt);
  expect(
    (await prisma.assetAvailability.findUnique({ where: { id: order.availabilityId } })).supplySnapshot
  ).toEqual([]);
});

it('does not publish private-only hours when an unpaid award is cancelled twice concurrently', async () => {
  const order = await award();
  const outcomes = await Promise.allSettled([
    orders.cancel(order.id, auth(f.buyer)),
    orders.cancel(order.id, auth(f.buyer))
  ]);
  expect(outcomes.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(outcomes.find((r) => r.status === 'rejected').reason).toMatchObject({ statusCode: 409 });
  expect(await supply()).toEqual([]);
  const hold = await prisma.assetAvailability.findUnique({ where: { id: order.availabilityId } });
  expect(hold).toMatchObject({ status: 'CANCELLED', supplySnapshot: [] });
  expect(serializeAvailability(hold)).not.toHaveProperty('supplySnapshot');
});
it('expires a private hold without opening it to catalogue Buyers', async () => {
  const order = await award();
  await expirePendingOrders({ now: new Date(+new Date(order.paymentExpiresAt) + 1), orderIds: [order.id] });
  expect((await prisma.order.findUnique({ where: { id: order.id } })).status).toBe('CANCELLED');
  expect(await supply()).toEqual([]);
});
it('restores two original fragments without opening the gap, retaining notes, exact rates and hours', async () => {
  const operatingHours = {
    timeZone: 'Asia/Jakarta',
    daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
    opensAt: '08:00',
    closesAt: '17:00'
  };
  await publish(1, 3, { notes: 'Left contract', operatingHours });
  await publish(4, 6, { notes: 'Right contract', operatingHours });
  const order = await award();
  await orders.cancel(order.id, auth(f.buyer));
  const restored = await supply();
  expect(restored.map((w) => [+w.startAt, +w.endAt])).toEqual([
    [+at(1), +at(3)],
    [+at(4), +at(6)]
  ]);
  expect(restored.map((w) => w.notes)).toEqual(['Left contract', 'Right contract']);
  for (const row of restored) {
    expect(String(row.priceAmount)).toBe('150000.25');
    expect(row.operatingHours).toEqual(operatingHours);
  }
});
it('preserves the existing full-window release path when the offer was entirely covered by supply', async () => {
  await publish(1, 6, { notes: 'Public window' });
  const order = await award();
  await orders.cancel(order.id, auth(f.buyer));
  const restored = await supply();
  expect(restored).toHaveLength(1);
  expect(restored[0]).toMatchObject({ startAt: at(1), endAt: at(6), notes: 'Public window' });
});
it('keeps pooled private offers separate from published supply on release', async () => {
  await prisma.asset.update({ where: { id: f.asset }, data: { totalQuantity: 3 } });
  const order = await award(2);
  await orders.cancel(order.id, auth(f.buyer));
  expect(await supply()).toEqual([]);
});
it('moves a paid private offer without leaving the old schedule publicly bookable or repricing its receipt', async () => {
  const order = await award();
  await wallets.topUp(auth(f.buyer), { amount: 1000000, currency: 'IDR' }, randomUUID());
  await payments.create(
    auth(f.buyer),
    actor(f.buyer),
    { targetType: 'AUCTION_ORDER', targetId: order.id },
    randomUUID()
  );
  const receiptBefore = await prisma.payment.findFirst({ where: { orderId: order.id } });
  const proposal = await changes.propose(order.id, auth(f.buyer), {
    startAt: at(7),
    endAt: at(10),
    amount: 350000
  });
  await changes.accept(order.id, proposal.id, auth(f.seller, 'VENDOR'));
  const moved = await prisma.order.findUnique({ where: { id: order.id } });
  expect(moved).toMatchObject({ bookingStartAt: at(7), bookingEndAt: at(10) });
  expect(await supply()).toEqual([]);
  expect((await prisma.assetAvailability.findUnique({ where: { id: order.availabilityId } })).status).toBe(
    'CANCELLED'
  );
  const receiptAfter = await prisma.payment.findUnique({ where: { id: receiptBefore.id } });
  expect(String(receiptAfter.amount)).toBe('300000');
  expect(Number((await prisma.wallet.findFirst({ where: { userId: f.buyer } })).balance)).toBe(650000);
});
