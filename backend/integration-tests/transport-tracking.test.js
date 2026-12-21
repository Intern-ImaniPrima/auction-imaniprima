const { randomUUID } = require('node:crypto');
const http = require('supertest');
jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({
    sellerKybRequired: true,
    buyerKycRequired: false,
    buyerKycThresholdAmount: null,
    listingApprovalRequired: false,
    defaultCurrency: 'IDR',
    paymentSimulationMode: 'WALLET'
  })
}));
const prisma = require('../src/config/prisma');
const config = require('../src/modules/marketplace-config/marketplace-config.service');
const app = require('../src/app');
const { assertFixtureDatabase } = require('./support/fixture-roles');
const { signAccessToken } = require('../src/modules/auth/token.service');
const { configure } = require('../scripts/configure-transport-categories');
const rentals = require('../src/modules/rentals/rental.service');
const assets = require('../src/modules/assets/asset.service');
const availability = require('../src/modules/availabilities/availability.service');
const bids = require('../src/modules/bids/bid.service');
const auctions = require('../src/modules/auctions/auction.service');
const wallets = require('../src/modules/wallets/wallet.service');
const payments = require('../src/modules/payments/payment.service');
const pools = require('../src/modules/inventory-pools/inventory-pool.service');
const rentalChanges = require('../src/modules/rentals/rental-change.service');
const orderChanges = require('../src/modules/orders/order-change.service');

const f = { buyer: randomUUID(), seller: randomUUID(), outsider: randomUUID(), admin: randomUUID() };
const tokens = {},
  createdTypes = [],
  categories = [],
  units = [];
let safe = false,
  direct,
  reverse,
  active;
const auth = (name) => ({
  userId: f[name],
  roles: [name === 'admin' ? 'ADMIN' : name === 'buyer' ? 'BUYER' : 'VENDOR']
});
const user = (name) => ({ id: f[name], roles: auth(name).roles, verificationStatus: 'VERIFIED' });
const call = (method, path, actor = 'seller', body) => {
  const req = http(app)[method](`/api/v1/tracking${path}`).set('Authorization', `Bearer ${tokens[actor]}`);
  return body === undefined ? req : req.send(body);
};
const routeCoordinates = [
  [106.80123, -6.10123],
  [106.85123, -6.12123]
];
const orderPath = (type, id) => `/orders/${type}/${id}`;
async function pay(type, order, amount) {
  await wallets.topUp(auth('buyer'), { amount, currency: 'IDR' }, randomUUID());
  const result = await payments.create(
    auth('buyer'),
    user('buyer'),
    { targetType: type, targetId: order.id },
    randomUUID()
  );
  expect(result.data.amount).toBe(amount);
}
async function newUnit(label, extra = {}) {
  const response = await call('post', '/units', 'seller', {
    assetId: direct.assetId,
    label,
    routeCoordinates,
    ...extra
  }).expect(201);
  units.push(response.body.data.id);
  return response.body.data;
}
const assign = (unit, type, id, actor = 'seller') =>
  call('put', `/units/${unit}/assignment`, actor, { targetType: type, targetId: id });
// Historical/current read fixtures do not mutate immutable transaction snapshots.
async function rentalFixture(startOffset, endOffset, status = 'CONFIRMED', extra = {}) {
  return prisma.rentalOrder.create({
    data: {
      buyerId: f.buyer,
      vendorId: f.seller,
      assetId: direct.assetId,
      availabilityId: direct.availabilityId,
      bookingStartAt: new Date(Date.now() + startOffset),
      bookingEndAt: new Date(Date.now() + endOffset),
      unitPriceAmount: 100000,
      durationUnit: 'day',
      billableUnits: 1,
      quantity: 2,
      priceAmount: (extra.quantity ?? 2) * 100000,
      status,
      specificationSnapshot: {},
      ...extra
    }
  });
}

beforeAll(async () => {
  assertFixtureDatabase();
  safe = true;
  for (const name of Object.keys(f)) {
    const role = await prisma.role.upsert({
      where: { name: auth(name).roles[0] },
      create: { name: auth(name).roles[0] },
      update: {}
    });
    await prisma.user.create({
      data: {
        id: f[name],
        name: `Transport fixture ${name}`,
        email: `${f[name]}@example.test`,
        passwordHash: 'integration-only-not-login',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        roles: { create: { roleId: role.id } },
        ...(name === 'admin' ? { mfa: { create: { enabledAt: new Date('2026-01-01') } } } : {})
      }
    });
    const session = await prisma.refreshToken.create({
      data: {
        userId: f[name],
        tokenHash: randomUUID(),
        expiresAt: new Date(Date.now() + 86400000),
        mfaVerifiedAt: new Date()
      }
    });
    tokens[name] = signAccessToken({ id: f[name] }, session.id);
  }
  for (const [code, valueType] of [
    ['NUMERIC_SPEC', 'NUMBER'],
    ['TEXT_SPEC', 'TEXT'],
    ['SINGLE_SELECT_SPEC', 'SINGLE_SELECT'],
    ['DIMENSION', 'DIMENSION'],
    ['BOOLEAN_SPEC', 'BOOLEAN']
  ]) {
    if (!(await prisma.attributeType.findUnique({ where: { code } }))) {
      const type = await prisma.attributeType.create({
        data: { code, name: code, valueType, description: 'Synthetic transport fixture' }
      });
      createdTypes.push(type.id);
    }
  }
  const preview = await configure(prisma);
  categories.push(...preview.categories.filter((item) => item.action === 'CREATE').map((item) => item.slug));
  const applied = await configure(prisma, { apply: true, actorId: f.admin });
  expect(applied.categories.map((item) => item.action)).not.toContain('CONFLICT');
  expect(
    (await configure(prisma, { apply: true, actorId: f.admin })).categories.every(
      (item) => item.action === 'UNCHANGED'
    )
  ).toBe(true);
  for (const [index, category] of applied.categories.entries()) {
    const slots = await prisma.categoryAttribute.findMany({
      where: { categoryId: category.id, isActive: true },
      include: { attributeType: true }
    });
    const attributeValues = slots
      .filter((slot) => slot.isRequired)
      .map((slot) => ({
        categoryAttributeId: slot.id,
        value:
          slot.attributeType.valueType === 'BOOLEAN'
            ? true
            : slot.attributeType.valueType === 'NUMBER'
              ? 12
              : slot.options.values[0]
      }));
    const asset = await assets.create(auth('seller'), user('seller'), {
      categoryId: category.id,
      name: `Synthetic ${category.name}`,
      description: `Layanan ${category.name} sintetis untuk pengujian pelacakan.`,
      locationMode: 'MOVING',
      assetType: 'OTHER',
      baseLocation: 'Jakarta',
      totalQuantity: 3,
      defaultPriceAmount: 100000,
      attributeValues
    });
    await assets.submit(asset.id, auth('seller'), user('seller'));
    const supply = await availability.create(asset.id, auth('seller'), user('seller'), {
      startAt: new Date('2099-01-01'),
      endAt: new Date('2100-01-01'),
      priceAmount: 100000,
      status: 'AVAILABLE'
    });
    if (index === 0) {
      direct = await rentals.create(auth('buyer'), user('buyer'), {
        availabilityId: supply.id,
        startAt: new Date('2099-02-01'),
        endAt: new Date('2099-02-04'),
        quantity: 2
      });
      expect(direct).toMatchObject({ quantity: 2, billableUnits: 3, priceAmount: 600000 });
      await pay('RENTAL_ORDER', direct, 600000);
    } else {
      const request = await prisma.serviceRequest.create({
        data: {
          buyerId: f.buyer,
          categoryId: category.id,
          requestType: 'OTHER',
          title: 'Synthetic vessel charter',
          status: 'ON_AUCTION',
          startAt: new Date('2099-03-01'),
          endAt: new Date('2099-03-04'),
          quantity: 1,
          maxBudget: 900000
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
          startingPrice: 900000
        }
      });
      const bid = await bids.create(auth('seller'), user('seller'), {
        auctionId: auction.id,
        assetId: asset.id,
        quantity: 1,
        amount: 250000
      });
      const awarded = await auctions.selectWinner(auction.id, auth('buyer'), bid.id);
      reverse = await prisma.order.findUniqueOrThrow({ where: { id: awarded.order.id } });
      expect(Number(reverse.amount)).toBe(250000);
      await pay('AUCTION_ORDER', reverse, 250000);
    }
  }
}, 60000);

afterAll(async () => {
  if (safe) {
    const ids = Object.values(f);
    await prisma.trackingUnit.deleteMany({ where: { asset: { is: { ownerId: f.seller } } } });
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
    await prisma.orderTimelineEvent.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.payment.deleteMany({ where: { payerId: { in: ids } } });
    await prisma.walletTransaction.deleteMany({ where: { userId: { in: ids } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
    await prisma.idempotencyRecord.deleteMany({ where: { userId: { in: ids } } });
    await prisma.rentalChangeRequest.deleteMany({ where: { rentalOrder: { vendorId: f.seller } } });
    await prisma.orderChangeRequest.deleteMany({ where: { order: { vendorId: f.seller } } });
    await prisma.order.deleteMany({ where: { vendorId: f.seller } });
    await prisma.rentalOrder.deleteMany({ where: { vendorId: f.seller } });
    await prisma.bid.deleteMany({ where: { bidderId: f.seller } });
    await prisma.auction.deleteMany({ where: { creatorId: f.buyer } });
    await prisma.serviceRequest.deleteMany({ where: { buyerId: f.buyer } });
    await prisma.asset.deleteMany({ where: { ownerId: f.seller } });
    await prisma.inventoryPool.deleteMany({ where: { ownerId: f.seller } });
    await prisma.category.deleteMany({ where: { slug: { in: categories } } });
    await prisma.attributeType.deleteMany({ where: { id: { in: createdTypes } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
  await prisma.$disconnect();
});

describe('transport categories and restricted simulated tracking over HTTP/PostgreSQL', () => {
  it('creates valid generic rental and reverse transactions without special transport pricing', () => {
    expect(direct.priceAmount).toBe(600000);
    expect(Number(reverse.amount)).toBe(250000);
  });
  it('authenticates readers and blocks Buyer mutations and unknown source fields', async () => {
    await http(app).get('/api/v1/tracking/catalog').expect(401);
    await call('post', '/units', 'buyer', {}).expect(403);
    await call('post', '/units', 'seller', {
      assetId: direct.assetId,
      label: 'Spoof',
      routeCoordinates,
      source: 'GPS'
    }).expect(400);
    await call('get', '/catalog?limit=51', 'buyer').expect(400);
  });
  it('keeps catalog opt-in, coarse and free of private route/assignment/labels', async () => {
    const unit = await newUnit('Private identifier 001');
    expect(
      (await call('get', `/catalog?assetId=${direct.assetId}`, 'buyer').expect(200)).body.data.items
    ).toHaveLength(0);
    await call('patch', `/units/${unit.id}`, 'seller', { catalogVisible: true }).expect(200);
    const response = (await call('get', `/catalog?assetId=${direct.assetId}`, 'buyer').expect(200)).body.data;
    expect(response).toMatchObject({ source: 'SIMULATED', isLiveGps: false, pollAfterSeconds: 5 });
    expect(response.items[0]).toMatchObject({ precision: 'APPROXIMATE_SIMULATION', gridDegrees: 0.02 });
    for (const key of ['label', 'routeCoordinates', 'assignment', 'ownerId', 'email'])
      expect(response.items[0]).not.toHaveProperty(key);
    await prisma.asset.update({ where: { id: direct.assetId }, data: { status: 'INACTIVE' } });
    expect(
      (await call('get', `/catalog?assetId=${direct.assetId}`, 'buyer').expect(200)).body.data.items
    ).toHaveLength(0);
    await prisma.asset.update({ where: { id: direct.assetId }, data: { status: 'ACTIVE' } });
  });
  it('blocks non-owner changes and enforces physical stock and unique active labels', async () => {
    await call('patch', `/units/${units[0]}`, 'outsider', { paused: true }).expect(404);
    await call('get', '/admin', 'seller').expect(403);
    await newUnit('Private identifier 002');
    await call('post', '/units', 'seller', {
      assetId: direct.assetId,
      label: 'Private identifier 002',
      routeCoordinates
    }).expect(409);
    await newUnit('Private identifier 003');
    await call('post', '/units', 'seller', {
      assetId: direct.assetId,
      label: 'Over capacity',
      routeCoordinates
    }).expect(409);
    expect(
      (await call('get', '/admin', 'admin').expect(200)).body.data.items.some((item) => item.id === units[0])
    ).toBe(true);
  });
  it('follows physical stock: no fewer units than markers, no catalog marker while stock is all taken', async () => {
    // Three markers stand for three physical units, so stock cannot drop below three.
    await expect(
      assets.update(direct.assetId, auth('seller'), user('seller'), { totalQuantity: 2 })
    ).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('unit pelacakan') });
    const catalog = async () =>
      (await call('get', `/catalog?assetId=${direct.assetId}`, 'buyer').expect(200)).body.data.items;
    expect(await catalog()).toHaveLength(1);
    // All three units in maintenance now: the idle marker is not offered as available.
    const maintain = (quantity) =>
      prisma.inventoryMaintenance.create({
        data: {
          assetId: direct.assetId,
          clientRequestId: randomUUID(),
          quantity,
          startAt: new Date(Date.now() - 60000),
          endAt: new Date(Date.now() + 3600000),
          reason: 'Servis berkala unit',
          createdById: f.seller
        }
      });
    const cancel = (row) =>
      prisma.inventoryMaintenance.update({
        where: { id: row.id },
        data: { status: 'CANCELLED', cancelledAt: new Date() }
      });
    const all = await maintain(3);
    expect(await catalog()).toHaveLength(0);
    // One unit back from maintenance: the marker shows again; markers are not stock themselves.
    await cancel(all);
    const two = await maintain(2);
    expect(await catalog()).toHaveLength(1);
    await cancel(two);
  });
  it('keeps shared stock at or above the active markers of all its listings', async () => {
    const template = await prisma.asset.findUnique({ where: { id: direct.assetId } });
    const clone = (name) =>
      prisma.asset.create({
        data: {
          ownerId: template.ownerId,
          categoryId: template.categoryId,
          name,
          assetType: 'OTHER',
          status: 'ACTIVE',
          baseLocation: 'Jakarta',
          locationMode: 'MOVING',
          totalQuantity: 4
        }
      });
    const first = await clone('Pooled transport A');
    const second = await clone('Pooled transport B');
    const pool = await pools.create(auth('seller'), {
      physicalReference: 'POOL-' + first.id,
      name: 'Synthetic shared fleet',
      totalQuantity: 4
    });
    await pools.link(pool.id, auth('seller'), first.id);
    for (const label of ['Pool unit 1', 'Pool unit 2', 'Pool unit 3'])
      await newUnit(label, { assetId: first.id });
    await expect(pools.update(pool.id, auth('seller'), { totalQuantity: 2 })).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('unit pelacakan')
    });
    expect((await prisma.inventoryPool.findUnique({ where: { id: pool.id } })).totalQuantity).toBe(4);
    // A listing that brings its own markers cannot push the pool past its stock either.
    for (const label of ['Loose unit 1', 'Loose unit 2']) await newUnit(label, { assetId: second.id });
    await expect(pools.link(pool.id, auth('seller'), second.id)).rejects.toMatchObject({ statusCode: 409 });
    expect((await prisma.asset.findUnique({ where: { id: second.id } })).inventoryPoolId).toBeNull();
    await expect(pools.update(pool.id, auth('seller'), { totalQuantity: 3 })).resolves.toMatchObject({
      totalQuantity: 3
    });
  });
  it('hides catalog coordinates for suspended or unverified supply without changing its private units', async () => {
    await prisma.user.update({ where: { id: f.seller }, data: { verificationStatus: 'UNVERIFIED' } });
    expect(
      (await call('get', `/catalog?assetId=${direct.assetId}`, 'buyer').expect(200)).body.data.items
    ).toHaveLength(0);
    expect((await call('get', `/me?assetId=${direct.assetId}`).expect(200)).body.data.items).toHaveLength(3);
    await prisma.user.update({ where: { id: f.seller }, data: { verificationStatus: 'VERIFIED' } });
  });
  it('rejects GPS source spoofing, malformed geometry and dual order targets at the database boundary', async () => {
    for (const data of [
      { source: 'GPS' },
      {
        routeCoordinates: [
          [181, 0],
          [180, 1]
        ]
      },
      { orderId: reverse.id, rentalOrderId: direct.id }
    ]) {
      await expect(prisma.trackingUnit.update({ where: { id: units[0] }, data })).rejects.toThrow();
    }
  });
  it('serializes concurrent assignments and withholds exact coordinates before usage', async () => {
    await assign(units[0], 'RENTAL_ORDER', direct.id).expect(200);
    const results = await Promise.all([
      assign(units[1], 'RENTAL_ORDER', direct.id),
      assign(units[2], 'RENTAL_ORDER', direct.id)
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    const response = await call('get', orderPath('RENTAL_ORDER', direct.id), 'buyer').expect(200);
    expect(response.body.data).toMatchObject({ state: 'SCHEDULED', items: [] });
    await call('get', orderPath('RENTAL_ORDER', direct.id), 'outsider').expect(404);
  });
  it('reveals precise simulated frames only during confirmed usage and blocks removal/reassignment', async () => {
    active = await rentalFixture(-3600000, 3600000);
    const assigned = await prisma.trackingUnit.findMany({
      where: { assignments: { some: { rentalOrderId: direct.id } } }
    });
    for (const unit of assigned) await assign(unit.id, 'RENTAL_ORDER', active.id).expect(200);
    // Scheduling another date does not remove units from the later paid order.
    expect(
      await prisma.notification.count({
        where: { userId: f.buyer, type: 'TRACKING_UNIT_CHANGED', referenceId: direct.id }
      })
    ).toBe(0);
    expect(await prisma.trackingAssignment.count({ where: { rentalOrderId: direct.id } })).toBe(2);
    for (const actor of ['buyer', 'seller', 'admin']) {
      const response = (
        await call('get', `${orderPath('RENTAL_ORDER', active.id)}?limit=1`, actor).expect(200)
      ).body.data;
      expect(response).toMatchObject({ state: 'ACTIVE', meta: { total: 2, limit: 1 } });
      expect(response.items).toHaveLength(1);
      expect(response.items[0]).toMatchObject({
        source: 'SIMULATED',
        isLiveGps: false,
        precision: 'EXACT_SIMULATION'
      });
      expect(response.items[0]).not.toHaveProperty('routeCoordinates');
    }
    // The catalog shows units for hire, never one that sits at a renter's location right now.
    const catalog = (await call('get', `/catalog?assetId=${direct.assetId}`, 'buyer').expect(200)).body.data;
    expect(catalog.items.map((item) => item.id)).not.toContain(units[0]);
    await call('delete', `/units/${units[0]}`, 'seller').expect(409);
    await assign(units[0], null, null).expect(409);
    await assign(units[0], 'AUCTION_ORDER', reverse.id).expect(409);
    await assign(units[0], 'RENTAL_ORDER', active.id).expect(200);
  });
  it('pauses and resumes without changing prices, stock or order status', async () => {
    const paused = (await call('patch', `/units/${units[0]}`, 'seller', { paused: true }).expect(200)).body
      .data;
    const again = (await call('get', `/me?assetId=${direct.assetId}`).expect(200)).body.data.items.find(
      (item) => item.id === units[0]
    );
    expect(again.position).toEqual(paused.position);
    const resumed = (await call('patch', `/units/${units[0]}`, 'seller', { paused: false }).expect(200)).body
      .data;
    expect(resumed.simulationState).toBe('RUNNING');
    const order = await prisma.rentalOrder.findUniqueOrThrow({ where: { id: direct.id } });
    expect(Number(order.priceAmount)).toBe(600000);
    expect(order.status).toBe('CONFIRMED');
    expect(
      await prisma.auditLog.count({ where: { actorId: f.seller, entityType: 'TrackingUnit' } })
    ).toBeGreaterThan(0);
  });
  it('returns no exact frames after expiry/completion/cancellation or before payment', async () => {
    const ended = await rentalFixture(-7200000, -3600000);
    expect(
      (await call('get', orderPath('RENTAL_ORDER', ended.id), 'buyer').expect(200)).body.data
    ).toMatchObject({ state: 'ENDED', items: [] });
    for (const [status, state] of [
      ['PENDING_PAYMENT', 'AWAITING_PAYMENT'],
      ['CANCELLED', 'CANCELLED'],
      ['COMPLETED', 'ENDED']
    ]) {
      const fixture = await rentalFixture(-3600000, 3600000, status);
      expect(
        (await call('get', orderPath('RENTAL_ORDER', fixture.id), 'buyer').expect(200)).body.data
      ).toMatchObject({ state, items: [] });
    }
    await prisma.rentalOrder.update({ where: { id: active.id }, data: { status: 'COMPLETED' } });
    await assign(units[0], 'AUCTION_ORDER', reverse.id).expect(409);
    const vessel = await newUnit('Vessel Demo', { assetId: reverse.assetId });
    await assign(vessel.id, 'AUCTION_ORDER', reverse.id, 'outsider').expect(404);
    await assign(vessel.id, 'AUCTION_ORDER', reverse.id).expect(200);
    expect(
      (await call('get', orderPath('AUCTION_ORDER', reverse.id), 'buyer').expect(200)).body.data.state
    ).toBe('SCHEDULED');
    await call('delete', `/units/${units[0]}`, 'seller').expect(200);
  });
  it('rejects unpaid/ended assignment and returns an empty state for active orders without a unit', async () => {
    const pending = await rentalFixture(-3600000, 3600000, 'PENDING_PAYMENT');
    await assign(units[1], 'RENTAL_ORDER', pending.id).expect(409);
    const expired = await rentalFixture(-7200000, -3600000);
    await assign(units[1], 'RENTAL_ORDER', expired.id).expect(409);
    const empty = await rentalFixture(-3600000, 3600000);
    expect(
      (await call('get', orderPath('RENTAL_ORDER', empty.id), 'buyer').expect(200)).body.data
    ).toMatchObject({ state: 'NOT_CONFIGURED', items: [] });
  });
  it('limits tracking to categories the admin enabled and lets the owner correct a route', async () => {
    expect(
      (await prisma.category.findMany({ where: { slug: { in: ['sewa-truk', 'sewa-kapal'] } } })).every(
        (category) => category.trackingEnabled
      )
    ).toBe(true);
    const { categoryId } = await prisma.asset.findUniqueOrThrow({ where: { id: direct.assetId } });
    await prisma.category.update({ where: { id: categoryId }, data: { trackingEnabled: false } });
    await call('post', '/units', 'seller', {
      assetId: direct.assetId,
      label: 'Category not enabled',
      routeCoordinates
    }).expect(409);
    expect(
      (await call('get', `/catalog?assetId=${direct.assetId}`, 'buyer').expect(200)).body.data.items
    ).toHaveLength(0);
    await prisma.category.update({ where: { id: categoryId }, data: { trackingEnabled: true } });

    const corrected = [
      [106.81, -6.11],
      [106.83, -6.12],
      [106.86, -6.13]
    ];
    const before = await prisma.trackingUnit.findUniqueOrThrow({ where: { id: units[1] } });
    const updated = (
      await call('patch', `/units/${units[1]}`, 'seller', {
        routeCoordinates: corrected,
        durationSeconds: 600
      }).expect(200)
    ).body.data;
    expect(updated).toMatchObject({ routeCoordinates: corrected, durationSeconds: 600 });
    const after = await prisma.trackingUnit.findUniqueOrThrow({ where: { id: units[1] } });
    expect(+after.startedAt).toBeGreaterThan(+before.startedAt);
    await call('patch', `/units/${units[1]}`, 'outsider', { routeCoordinates: corrected }).expect(404);
    await call('patch', `/units/${units[1]}`, 'seller', { routeCoordinates: [[106.8, -6.1]] }).expect(400);
  });
  it('requires KYB for new tracking supply and an actual admin for category configuration', async () => {
    const policy = await config.ensureConfig();
    expect(policy.sellerKybRequired).toBe(true);
    await prisma.user.update({ where: { id: f.seller }, data: { verificationStatus: 'UNVERIFIED' } });
    await call('post', '/units', 'seller', {
      assetId: direct.assetId,
      label: 'Not verified',
      routeCoordinates
    }).expect(403);
    await prisma.user.update({ where: { id: f.seller }, data: { verificationStatus: 'VERIFIED' } });
    await expect(configure(prisma, { apply: true, actorId: f.seller })).rejects.toThrow('administrator');
  });
});

describe('explicit tracking promise and order readiness', () => {
  let promised, trackedUnits;
  const readiness = (id, body, actor = 'seller') =>
    http(app)
      .patch('/api/v1/rentals/' + id + '/acknowledge')
      .set('Authorization', 'Bearer ' + tokens[actor])
      .send(body);
  async function paidRental(start, end) {
    const supply = await prisma.assetAvailability.findFirstOrThrow({
      where: {
        assetId: direct.assetId,
        status: 'AVAILABLE',
        endAt: { gte: new Date(end) },
        startAt: { lte: new Date(start) }
      }
    });
    const order = await rentals.create(auth('buyer'), user('buyer'), {
      availabilityId: supply.id,
      startAt: new Date(start),
      endAt: new Date(end),
      quantity: 1
    });
    await pay('RENTAL_ORDER', order, order.priceAmount);
    return order;
  }

  it('keeps old contracts unchanged and rejects an underconfigured new booking', async () => {
    const old = await prisma.rentalOrder.findUniqueOrThrow({ where: { id: direct.id } });
    const before = old.specificationSnapshot;
    await assets.update(direct.assetId, auth('seller'), user('seller'), { trackingMode: 'SIMULATED' });
    const privateDetail = await http(app)
      .get(`/api/v1/assets/${direct.assetId}`)
      .set('Authorization', `Bearer ${tokens.seller}`)
      .expect(200);
    expect(privateDetail.body.data.trackingReadiness.ready).toBe(false);
    expect(privateDetail.body.data.trackingReadiness.registeredQuantity).toBeLessThan(
      privateDetail.body.data.trackingReadiness.requiredQuantity
    );
    for (const actor of ['buyer', 'outsider']) {
      const publicDetail = await http(app)
        .get(`/api/v1/assets/${direct.assetId}`)
        .set('Authorization', `Bearer ${tokens[actor]}`)
        .expect(200);
      expect(publicDetail.body.data).not.toHaveProperty('trackingReadiness');
    }
    expect(
      (await prisma.rentalOrder.findUniqueOrThrow({ where: { id: direct.id } })).specificationSnapshot
    ).toEqual(before);
    const supply = await prisma.assetAvailability.findFirstOrThrow({
      where: { assetId: direct.assetId, status: 'AVAILABLE', endAt: { gt: new Date('2099-07-01') } }
    });
    const payload = {
      availabilityId: supply.id,
      startAt: new Date('2099-07-01'),
      endAt: new Date('2099-07-02'),
      quantity: 2
    };
    await expect(rentals.create(auth('buyer'), user('buyer'), payload)).rejects.toThrow('seluruh stok');
    await newUnit('Complete tracked stock');
    const readyDetail = await assets.getById(direct.assetId, auth('seller'));
    expect(readyDetail.trackingReadiness).toMatchObject({ ready: true });
    expect(readyDetail.trackingReadiness.registeredQuantity).toBe(
      readyDetail.trackingReadiness.requiredQuantity
    );
    trackedUnits = await prisma.trackingUnit.findMany({
      where: { assetId: direct.assetId, retiredAt: null }
    });
    promised = await rentals.create(auth('buyer'), user('buyer'), payload);
    expect(promised.trackingMode).toBe('SIMULATED');
    expect(promised.specificationSnapshot.listing.trackingMode).toBe('SIMULATED');
    await call('get', orderPath('RENTAL_ORDER', promised.id), 'buyer')
      .expect(200)
      .expect((response) =>
        expect(response.body.data).toMatchObject({ state: 'AWAITING_PAYMENT', items: [] })
      );
    await readiness(promised.id, { trackingUnitIds: trackedUnits.slice(0, 2).map((unit) => unit.id) }).expect(
      409
    );
    await pay('RENTAL_ORDER', promised, 200000);
  });

  it('validates roles and complete selections, rolling back readiness on failure', async () => {
    const path = orderPath('RENTAL_ORDER', promised.id) + '/units';
    await call('get', path, 'buyer').expect(403);
    await call('get', path, 'outsider').expect(404);
    const candidates = (await call('get', path).expect(200)).body.data;
    expect(candidates.requiredQuantity).toBe(2);
    expect(candidates.items).toHaveLength(3);
    expect(candidates.items[0]).not.toHaveProperty('position');
    await readiness(promised.id, {}).expect(400);
    const ids = trackedUnits.slice(0, 2).map((unit) => unit.id);
    await readiness(promised.id, { trackingUnitIds: [ids[0], ids[0]] }).expect(400);
    await readiness(promised.id, { trackingUnitIds: [ids[0], randomUUID()] }).expect(409);
    expect(
      (await prisma.rentalOrder.findUniqueOrThrow({ where: { id: promised.id } })).sellerAcknowledgedAt
    ).toBeNull();
    expect(await prisma.trackingAssignment.count({ where: { rentalOrderId: promised.id } })).toBe(0);
    await readiness(promised.id, { trackingUnitIds: ids }).expect(200);
    await readiness(promised.id, { trackingUnitIds: ids }).expect(200);
    expect(await prisma.trackingAssignment.count({ where: { rentalOrderId: promised.id } })).toBe(2);
    expect(
      await prisma.auditLog.count({
        where: { entityId: promised.id, action: 'TRACKING_ORDER_UNITS_ASSIGNED' }
      })
    ).toBe(1);
    await call('delete', '/units/' + ids[0]).expect(409);
    await assign(ids[0], null, null).expect(409);
  });

  it('serializes concurrent readiness trying to take the same unit', async () => {
    const orders = [];
    for (const month of ['08', '08']) {
      const supply = await prisma.assetAvailability.findFirstOrThrow({
        where: {
          assetId: direct.assetId,
          status: 'AVAILABLE',
          endAt: { gt: new Date('2099-' + month + '-02') }
        }
      });
      const order = await rentals.create(auth('buyer'), user('buyer'), {
        availabilityId: supply.id,
        startAt: new Date('2099-' + month + '-01'),
        endAt: new Date('2099-' + month + '-02'),
        quantity: 1
      });
      await pay('RENTAL_ORDER', order, 100000);
      orders.push(order);
    }
    const id = trackedUnits[2].id;
    const results = await Promise.all(orders.map((order) => readiness(order.id, { trackingUnitIds: [id] })));
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(
      await prisma.rentalOrder.count({
        where: {
          id: { in: orders.map((order) => order.id) },
          sellerAcknowledgedAt: { not: null }
        }
      })
    ).toBe(1);
  });

  it('reads assigned names with pagination after the schedule ends without exposing positions or changing eligibility', async () => {
    const path = orderPath('RENTAL_ORDER', promised.id);
    const listed = (await call('get', path + '/assignments?limit=1').expect(200)).body.data;
    expect(listed).toMatchObject({ requiredQuantity: 2, canChange: true, meta: { total: 2, totalPages: 2 } });
    expect(Object.keys(listed.items[0]).sort()).toEqual(['id', 'label']);
    const second = (await call('get', path + '/assignments?limit=1&page=2').expect(200)).body.data;
    expect(second.items).toHaveLength(1);
    expect(second.items[0].id).not.toBe(listed.items[0].id);
    for (const role of ['buyer', 'admin']) await call('get', path + '/assignments', role).expect(403);
    await call('get', path + '/assignments', 'outsider').expect(404);
    await call('get', path + '/assignments?limit=51').expect(400);
    // Construct historical synthetic data directly; never rewrite an immutable booking snapshot.
    const ended = await rentalFixture(-7200000, -3600000, 'CONFIRMED', {
      specificationSnapshot: promised.specificationSnapshot
    });
    await prisma.trackingAssignment.createMany({
      data: trackedUnits.slice(0, 2).map((unit) => ({
        unitId: unit.id,
        rentalOrderId: ended.id
      }))
    });
    const endedPath = orderPath('RENTAL_ORDER', ended.id);
    expect((await call('get', endedPath + '/assignments').expect(200)).body.data).toMatchObject({
      canChange: false,
      meta: { total: 2 }
    });
    await call('get', endedPath + '/units').expect(409);
    expect((await call('get', endedPath, 'buyer').expect(200)).body.data).toMatchObject({
      state: 'ENDED',
      items: []
    });
    await readiness(ended.id, { trackingUnitIds: trackedUnits.slice(0, 2).map((unit) => unit.id) }).expect(
      409
    );
  });

  it('keeps two non-overlapping future assignments on one unit, including concurrent readiness', async () => {
    const a = await paidRental('2099-09-10', '2099-09-11');
    const b = await paidRental('2099-09-12', '2099-09-13');
    const id = trackedUnits[0].id;
    const responses = await Promise.all(
      [a, b].map((order) => readiness(order.id, { trackingUnitIds: [id] }))
    );
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(
      await prisma.trackingAssignment.count({ where: { unitId: id, rentalOrderId: { in: [a.id, b.id] } } })
    ).toBe(2);
    for (const order of [a, b]) {
      const candidates = (await call('get', orderPath('RENTAL_ORDER', order.id) + '/units').expect(200)).body
        .data;
      expect(candidates.items.find((item) => item.id === id)).toMatchObject({
        selected: true,
        selectable: true
      });
      const scheduled = (await call('get', orderPath('RENTAL_ORDER', order.id), 'buyer').expect(200)).body
        .data;
      expect(scheduled).toMatchObject({ state: 'SCHEDULED', items: [] });
    }
    const mine = (await call('get', '/me?assetId=' + direct.assetId).expect(200)).body.data.items.find(
      (item) => item.id === id
    );
    expect(mine.scheduledAssignments.map((assignment) => assignment.targetId)).toEqual(
      expect.arrayContaining([a.id, b.id])
    );
    await assign(id, null, null).expect(409);
  });

  it('rolls back an accepted date change if a selected unit was assigned elsewhere after proposal', async () => {
    const a = await paidRental('2099-11-10', '2099-11-11');
    const b = await paidRental('2099-11-14', '2099-11-15');
    const id = trackedUnits[0].id;
    await readiness(a.id, { trackingUnitIds: [id] }).expect(200);
    const proposal = await rentalChanges.propose(a.id, auth('buyer'), {
      startAt: new Date('2099-11-14'),
      endAt: new Date('2099-11-16')
    });
    await readiness(b.id, { trackingUnitIds: [id] }).expect(200);
    const before = await prisma.wallet.findUniqueOrThrow({ where: { userId: f.buyer } });
    await expect(rentalChanges.accept(a.id, proposal.id, auth('seller'))).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('Unit pelacakan')
    });
    const saved = await prisma.rentalOrder.findUniqueOrThrow({
      where: { id: a.id },
      include: { availability: true }
    });
    expect(saved.bookingStartAt).toEqual(new Date('2099-11-10'));
    expect(saved.availability.status).toBe('RESERVED');
    expect(saved.availability.startAt).toEqual(saved.bookingStartAt);
    expect(Number((await prisma.wallet.findUniqueOrThrow({ where: { userId: f.buyer } })).balance)).toBe(
      Number(before.balance)
    );
    expect((await prisma.rentalChangeRequest.findUniqueOrThrow({ where: { id: proposal.id } })).status).toBe(
      'PENDING'
    );
  });

  it('does not expose tracking for an explicit no-tracking contract after listing edits', async () => {
    const fixture = await prisma.rentalOrder.create({
      data: {
        buyerId: f.buyer,
        vendorId: f.seller,
        assetId: direct.assetId,
        availabilityId: direct.availabilityId,
        bookingStartAt: new Date(Date.now() - 3600000),
        bookingEndAt: new Date(Date.now() + 3600000),
        unitPriceAmount: 100000,
        durationUnit: 'day',
        billableUnits: 1,
        priceAmount: 100000,
        status: 'CONFIRMED',
        specificationSnapshot: { listing: { trackingMode: 'NONE' } }
      }
    });
    await call('get', orderPath('RENTAL_ORDER', fixture.id), 'buyer')
      .expect(200)
      .expect((response) => expect(response.body.data).toMatchObject({ state: 'NOT_OFFERED', items: [] }));
    await assign(trackedUnits[0].id, 'RENTAL_ORDER', fixture.id).expect(409);
  });

  it('freezes tracking on reverse offers even when the listing changes before award', async () => {
    await assets.update(reverse.assetId, auth('seller'), user('seller'), { trackingMode: 'SIMULATED' });
    for (const label of ['Vessel reserve 2', 'Vessel reserve 3'])
      await newUnit(label, { assetId: reverse.assetId });
    const source = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: reverse.serviceRequestId } });
    const request = await prisma.serviceRequest.create({
      data: {
        buyerId: f.buyer,
        categoryId: source.categoryId,
        requestType: 'OTHER',
        title: 'Tracked vessel charter',
        status: 'ON_AUCTION',
        startAt: new Date('2099-10-01'),
        endAt: new Date('2099-10-02'),
        quantity: 1,
        maxBudget: 900000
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
        startingPrice: 900000
      }
    });
    const bid = await bids.create(auth('seller'), user('seller'), {
      auctionId: auction.id,
      assetId: reverse.assetId,
      amount: 250000,
      currency: 'IDR'
    });
    expect(bid.offerSnapshot.trackingMode).toBe('SIMULATED');
    await assets.update(reverse.assetId, auth('seller'), user('seller'), { trackingMode: 'NONE' });
    await auctions.selectWinner(auction.id, auth('buyer'), bid.id);
    const order = await prisma.order.findFirstOrThrow({ where: { auctionId: auction.id } });
    await pay('AUCTION_ORDER', order, 250000);
    const assigned = await prisma.trackingUnit.findMany({
      where: { assetId: reverse.assetId, retiredAt: null }
    });
    const free = assigned.find((unit) => !unit.orderId);
    const response = await http(app)
      .patch('/api/v1/orders/' + order.id + '/acknowledge')
      .set('Authorization', 'Bearer ' + tokens.seller)
      .send({ trackingUnitIds: [free.id] })
      .expect(200);
    expect(response.body.data.trackingMode).toBe('SIMULATED');
    await call('get', orderPath('AUCTION_ORDER', order.id), 'buyer')
      .expect(200)
      .expect((value) => expect(value.body.data).toMatchObject({ state: 'SCHEDULED', items: [] }));
  });

  it('protects frozen turnaround buffers and permits an exact boundary handover', async () => {
    await prisma.asset.update({ where: { id: direct.assetId }, data: { bufferAfterMinutes: 60 } });
    const slot = await prisma.assetAvailability.create({
      data: {
        assetId: direct.assetId,
        status: 'RESERVED',
        pooledReservation: true,
        quantity: 1,
        startAt: new Date('2099-12-10'),
        endAt: new Date('2099-12-11'),
        bufferAfterMinutes: 60
      }
    });
    expect(slot.bufferAfterMinutes).toBe(60);
    await prisma.asset.update({ where: { id: direct.assetId }, data: { bufferAfterMinutes: 0 } });
    const a = await rentalFixture(0, 1, 'CONFIRMED', {
      quantity: 1,
      availabilityId: slot.id,
      bookingStartAt: slot.startAt,
      bookingEndAt: slot.endAt
    });
    const b = await rentalFixture(0, 1, 'CONFIRMED', {
      quantity: 1,
      bookingStartAt: new Date('2099-12-11T00:30:00Z'),
      bookingEndAt: new Date('2099-12-12')
    });
    const c = await rentalFixture(0, 1, 'CONFIRMED', {
      quantity: 1,
      bookingStartAt: new Date('2099-12-11T01:00:00Z'),
      bookingEndAt: new Date('2099-12-12')
    });
    const id = trackedUnits[0].id;
    await assign(id, 'RENTAL_ORDER', a.id).expect(200);
    await assign(id, 'RENTAL_ORDER', b.id).expect(409);
    await assign(id, 'RENTAL_ORDER', c.id).expect(200);
  });

  it('revalidates scheduled vessel units when a Reverse amendment is accepted', async () => {
    await assets.update(reverse.assetId, auth('seller'), user('seller'), { trackingMode: 'SIMULATED' });
    const template = await prisma.serviceRequest.findUniqueOrThrow({
      where: { id: reverse.serviceRequestId }
    });
    async function paidReverse(start, end) {
      const request = await prisma.serviceRequest.create({
        data: {
          buyerId: f.buyer,
          categoryId: template.categoryId,
          requestType: 'OTHER',
          title: 'Scheduled vessel charter',
          status: 'ON_AUCTION',
          startAt: new Date(start),
          endAt: new Date(end),
          quantity: 1,
          maxBudget: 900000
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
          startingPrice: 900000
        }
      });
      const bid = await bids.create(auth('seller'), user('seller'), {
        auctionId: auction.id,
        assetId: reverse.assetId,
        amount: 250000
      });
      const awarded = await auctions.selectWinner(auction.id, auth('buyer'), bid.id);
      await pay('AUCTION_ORDER', awarded.order, 250000);
      return awarded.order;
    }
    const a = await paidReverse('2099-11-01', '2099-11-02');
    const b = await paidReverse('2099-11-05', '2099-11-06');
    const id = (
      await prisma.trackingUnit.findFirstOrThrow({ where: { assetId: reverse.assetId, retiredAt: null } })
    ).id;
    await assign(id, 'AUCTION_ORDER', a.id).expect(200);
    const proposal = await orderChanges.propose(a.id, auth('buyer'), {
      startAt: new Date('2099-11-05'),
      endAt: new Date('2099-11-07'),
      amount: 300000
    });
    await assign(id, 'AUCTION_ORDER', b.id).expect(200);
    const before = await prisma.wallet.findUniqueOrThrow({ where: { userId: f.buyer } });
    await expect(orderChanges.accept(a.id, proposal.id, auth('seller'))).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('Unit pelacakan')
    });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: a.id } })).bookingStartAt).toEqual(
      new Date('2099-11-01')
    );
    expect(Number((await prisma.wallet.findUniqueOrThrow({ where: { userId: f.buyer } })).balance)).toBe(
      Number(before.balance)
    );
    expect(
      await prisma.trackingAssignment.count({ where: { unitId: id, orderId: { in: [a.id, b.id] } } })
    ).toBe(2);
  });
});
