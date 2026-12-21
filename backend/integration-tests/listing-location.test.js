const { randomUUID } = require('node:crypto');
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
const { assertFixtureDatabase, assignFixtureRoles } = require('./support/fixture-roles');
const { signAccessToken } = require('../src/modules/auth/token.service');
const assets = require('../src/modules/assets/asset.service');
const tracking = require('../src/modules/tracking/tracking.service');
const rentals = require('../src/modules/rentals/rental.service');
const payments = require('../src/modules/payments/payment.service');
const wallets = require('../src/modules/wallets/wallet.service');
const catalog = require('../src/modules/rentals/rental-catalog.service');

const point = { latitude: -6.175392, longitude: 106.827153 };
const HOUR = 3600000;
let f;
const auth = (name) => ({
  userId: f[name],
  roles: [name === 'seller' ? 'VENDOR' : name === 'admin' ? 'ADMIN' : 'BUYER']
});
const user = (name) => ({ id: f[name], roles: auth(name).roles, verificationStatus: 'VERIFIED' });
const patch = (id, payload) =>
  http(app).patch(`/api/v1/assets/${id}`).auth(f.token, { type: 'bearer' }).send(payload);
const unitPayload = (assetId) => ({
  assetId,
  label: 'Synthetic location marker',
  routeCoordinates: [
    [106.8, -6.1],
    [106.85, -6.12]
  ],
  durationSeconds: 300,
  catalogVisible: true
});

async function listing(extra = {}) {
  const asset = await assets.create(auth('seller'), user('seller'), {
    name: 'Synthetic generic rental',
    description: 'Layanan sewa sintetis untuk pengujian lokasi.',
    assetType: 'OTHER',
    categoryId: f.category,
    baseLocation: 'Jakarta',
    defaultPriceAmount: 100000,
    totalQuantity: 2,
    ...extra
  });
  return assets.submit(asset.id, auth('seller'), user('seller'));
}

beforeEach(async () => {
  assertFixtureDatabase();
  f = { seller: randomUUID(), buyer: randomUUID(), admin: randomUUID(), category: randomUUID() };
  await prisma.user.createMany({
    data: ['seller', 'buyer', 'admin'].map((name) => ({
      id: f[name],
      name: 'Synthetic location identity',
      email: `${f[name]}@example.test`,
      passwordHash: 'integration-only-not-login',
      status: 'ACTIVE',
      verificationStatus: 'VERIFIED',
      emailVerifiedAt: new Date()
    }))
  });
  await assignFixtureRoles(prisma, [
    [f.seller, 'VENDOR'],
    [f.buyer, 'BUYER'],
    [f.admin, 'ADMIN']
  ]);
  const session = await prisma.refreshToken.create({
    data: { userId: f.seller, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 86400000) }
  });
  f.token = signAccessToken({ id: f.seller }, session.id);
  await prisma.category.create({
    data: {
      id: f.category,
      slug: f.category,
      name: 'Generic location category',
      durationUnit: 'hour',
      status: 'ACTIVE',
      trackingEnabled: true
    }
  });
});
afterEach(async () => {
  const actorIds = [f.seller, f.buyer, f.admin];
  await prisma.trackingUnit.deleteMany({ where: { asset: { ownerId: f.seller } } });
  await prisma.notification.deleteMany({ where: { userId: { in: actorIds } } });
  await prisma.walletTransaction.deleteMany({ where: { userId: { in: actorIds } } });
  await prisma.payment.deleteMany({ where: { payerId: { in: actorIds } } });
  await prisma.idempotencyRecord.deleteMany({ where: { userId: { in: actorIds } } });
  await prisma.orderTimelineEvent.deleteMany({ where: { rentalOrder: { vendorId: f.seller } } });
  await prisma.rentalOrder.deleteMany({ where: { vendorId: f.seller } });
  await prisma.assetAvailability.deleteMany({ where: { asset: { ownerId: f.seller } } });
  await prisma.asset.deleteMany({ where: { ownerId: f.seller } });
  await prisma.category.deleteMany({ where: { id: f.category } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: actorIds } } });
  await prisma.wallet.deleteMany({ where: { userId: { in: actorIds } } });
  await prisma.refreshToken.deleteMany({ where: { userId: { in: actorIds } } });
  await prisma.user.deleteMany({ where: { id: { in: actorIds } } });
});
afterAll(() => prisma.$disconnect());

it('stores a Seller-selected pin through HTTP and only returns exact coordinates to owner/Admin', async () => {
  const created = await http(app).post('/api/v1/assets').auth(f.token, { type: 'bearer' }).send({
    name: 'Synthetic fixed location',
    description: 'Layanan lokasi tetap sintetis untuk pengujian.',
    assetType: 'OTHER',
    categoryId: f.category,
    baseLocation: 'Jakarta',
    locationMode: 'FIXED',
    mapPoint: point,
    defaultPriceAmount: 100000
  });
  expect(created.status).toBe(201);
  const id = created.body.data.id;
  expect(created.body.data).toMatchObject({
    locationMode: 'FIXED',
    mapPoint: point,
    mapPointPrecision: 'EXACT'
  });
  await assets.submit(id, auth('seller'), user('seller'));
  expect(await assets.getById(id, auth('admin'))).toMatchObject({
    mapPoint: point,
    mapPointPrecision: 'EXACT'
  });
  const publicView = await assets.getById(id, auth('buyer'));
  expect(publicView).toMatchObject({
    mapPoint: { latitude: -6.18, longitude: 106.82 },
    mapPointPrecision: 'APPROXIMATE'
  });
  expect(publicView).not.toHaveProperty('locationLatitude');
  expect(publicView).not.toHaveProperty('locationLongitude');
});

it('keeps existing create/update payloads working without inventing a point', async () => {
  const created = await listing();
  expect(created).toMatchObject({ locationMode: 'FIXED', mapPoint: null, mapPointPrecision: null });
  const edited = await patch(created.id, { name: 'Renamed fixed location' });
  expect(edited.status).toBe(200);
  expect(edited.body.data).toMatchObject({ locationMode: 'FIXED', mapPoint: null });
});

it('keeps omitted coordinates, supports explicit clearing, and retains zero', async () => {
  const created = await listing({ locationMode: 'MOVING', mapPoint: point });
  expect((await patch(created.id, { metadata: { note: 'unchanged pin' } })).body.data.mapPoint).toEqual(
    point
  );
  expect((await patch(created.id, { mapPoint: { latitude: 0, longitude: 0 } })).body.data.mapPoint).toEqual({
    latitude: 0,
    longitude: 0
  });
  const cleared = await patch(created.id, { mapPoint: null });
  expect(cleared.status).toBe(200);
  expect(cleared.body.data).toMatchObject({
    mapPoint: null,
    mapPointPrecision: null,
    locationMode: 'MOVING'
  });
  const saved = await prisma.asset.findUniqueOrThrow({ where: { id: created.id } });
  expect(saved.locationLatitude).toBeNull();
  expect(saved.locationLongitude).toBeNull();
});

it.each([
  { latitude: 91, longitude: 106 },
  { latitude: 1 },
  { latitude: '-6', longitude: 106 },
  { latitude: 1, longitude: 2, source: 'GPS' }
])('rejects an invalid map pin before changing persisted data: %j', async (mapPoint) => {
  const created = await listing({ mapPoint: point });
  expect((await patch(created.id, { mapPoint })).status).toBe(400);
  expect((await assets.getById(created.id, auth('seller'))).mapPoint).toEqual(point);
});

it('does not let a different account change the location', async () => {
  const created = await listing({ mapPoint: point });
  await expect(
    assets.update(created.id, auth('buyer'), user('buyer'), { mapPoint: null })
  ).rejects.toMatchObject({ statusCode: 403 });
});

it('only creates simulated tracking for MOVING assets while retaining category permission', async () => {
  const fixed = await listing();
  await expect(tracking.create(auth('seller'), user('seller'), unitPayload(fixed.id))).rejects.toMatchObject({
    statusCode: 409
  });
  await assets.update(fixed.id, auth('seller'), user('seller'), { locationMode: 'MOVING' });
  const unit = await tracking.create(auth('seller'), user('seller'), unitPayload(fixed.id));
  expect(unit).toMatchObject({ source: 'SIMULATED', isLiveGps: false });
  await prisma.category.update({ where: { id: f.category }, data: { trackingEnabled: false } });
  await expect(
    tracking.create(auth('seller'), user('seller'), { ...unitPayload(fixed.id), label: 'Another marker' })
  ).rejects.toMatchObject({ statusCode: 409 });
});

it('requires active tracking to be retired before changing to FIXED', async () => {
  const moving = await listing({ locationMode: 'MOVING' });
  const unit = await tracking.create(auth('seller'), user('seller'), unitPayload(moving.id));
  expect((await patch(moving.id, { locationMode: 'FIXED' })).status).toBe(409);
  expect((await assets.getById(moving.id, auth('seller'))).locationMode).toBe('MOVING');
  await tracking.retire(unit.id, auth('seller'));
  const edited = await patch(moving.id, { locationMode: 'FIXED', mapPoint: point });
  expect(edited.status).toBe(200);
  expect(edited.body.data).toMatchObject({ locationMode: 'FIXED', mapPoint: point });
});

it('serializes a concurrent mode change and tracking registration at the same resource boundary', async () => {
  const moving = await listing({ locationMode: 'MOVING' });
  const outcomes = await Promise.allSettled([
    tracking.create(auth('seller'), user('seller'), unitPayload(moving.id)),
    assets.update(moving.id, auth('seller'), user('seller'), { locationMode: 'FIXED' })
  ]);
  expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  expect(outcomes.find((result) => result.status === 'rejected').reason.statusCode).toBe(409);
  const saved = await prisma.asset.findUniqueOrThrow({ where: { id: moving.id } });
  const count = await prisma.trackingUnit.count({ where: { assetId: moving.id, retiredAt: null } });
  expect(saved.locationMode === 'FIXED' ? count === 0 : count === 1).toBe(true);
});

it('keeps catalog pins approximate and freezes the original exact point in the paid receipt', async () => {
  const fixed = await listing({ mapPoint: point });
  const startAt = new Date(Date.now() + 48 * HOUR),
    endAt = new Date(Date.now() + 50 * HOUR);
  const slot = await prisma.assetAvailability.create({
    data: { assetId: fixed.id, startAt, endAt, status: 'AVAILABLE', priceAmount: 100000, currency: 'IDR' }
  });
  const result = await catalog.list(auth('buyer'), { categoryId: f.category, page: 1, limit: 6 });
  expect(result.items[0].asset).toMatchObject({
    mapPoint: { latitude: -6.18, longitude: 106.82 },
    mapPointPrecision: 'APPROXIMATE'
  });
  const rental = await rentals.create(auth('buyer'), user('buyer'), {
    availabilityId: slot.id,
    startAt,
    endAt
  });
  await wallets.topUp(auth('buyer'), { amount: 500000, currency: 'IDR' }, randomUUID());
  await payments.create(
    auth('buyer'),
    user('buyer'),
    { targetType: 'RENTAL_ORDER', targetId: rental.id },
    randomUUID()
  );
  const originalReceipt = await payments.getReceipt('RENTAL_ORDER', rental.id, auth('buyer'));
  expect(originalReceipt.transaction.specificationSnapshot.listing).toMatchObject({
    locationMode: 'FIXED',
    mapPoint: point,
    mapPointPrecision: 'EXACT'
  });
  await assets.update(fixed.id, auth('seller'), user('seller'), {
    locationMode: 'MOVING',
    mapPoint: { latitude: -6.2, longitude: 106.9 }
  });
  expect(await payments.getReceipt('RENTAL_ORDER', rental.id, auth('buyer'))).toEqual(originalReceipt);
});

it('also enforces paired coordinate bounds in PostgreSQL', async () => {
  const created = await listing();
  await expect(
    prisma.asset.update({ where: { id: created.id }, data: { locationLatitude: 1 } })
  ).rejects.toThrow();
  await expect(
    prisma.asset.update({ where: { id: created.id }, data: { locationLatitude: 91, locationLongitude: 106 } })
  ).rejects.toThrow();
  await expect(
    prisma.asset.update({ where: { id: created.id }, data: { locationLatitude: 1, locationLongitude: 181 } })
  ).rejects.toThrow();
  expect((await assets.getById(created.id, auth('seller'))).mapPoint).toBeNull();
});
