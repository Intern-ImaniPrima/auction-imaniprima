const { randomUUID } = require('node:crypto');
const prisma = require('../src/config/prisma');
const { assertFixtureDatabase } = require('./support/fixture-roles');
const workspace = require('../src/modules/orders/order-workspace.service');

const ids = { buyer: randomUUID(), seller: randomUUID(), outsider: randomUUID(), asset: randomUUID() };
const rows = [];
const auctionIds = [];
const bidIds = [];
let slot;
let request;
let safe = false;
const qDefault = { kind: 'ALL', statusGroup: 'ALL', sort: 'PRIORITY', page: 1, limit: 3 };
const auth = (role = 'BUYER') => ({ userId: role === 'VENDOR' ? ids.seller : ids.buyer, roles: [role] });

function expected(actor, query) {
  const seller = actor.roles.includes('VENDOR');
  const visible = rows
    .filter((row) => {
      const participant = seller
        ? row.vendorId === actor.userId
        : actor.roles.includes('BUYER')
          ? row.buyerId === actor.userId
          : row.buyerId === actor.userId || row.vendorId === actor.userId;
      return participant && (query.kind === 'ALL' || query.kind === row.kind);
    })
    .map((row) => ({
      ...row,
      action: seller
        ? row.status === 'CONFIRMED' &&
          (row.bookingEndAt < new Date() ||
            (!row.sellerAcknowledgedAt && (row.kind === 'RENTAL' || row.orderType === 'REVERSE_AUCTION')))
        : row.status === 'PENDING_PAYMENT'
    }));
  const facets = {
    all: visible.length,
    actionRequired: visible.filter((row) => row.action).length,
    inProgress: visible.filter((row) => ['PENDING_PAYMENT', 'CONFIRMED'].includes(row.status)).length,
    completed: visible.filter((row) => row.status === 'COMPLETED').length,
    cancelled: visible.filter((row) => row.status === 'CANCELLED').length
  };
  const selected = visible.filter((row) => {
    if (query.statusGroup === 'ACTION_REQUIRED') return row.action;
    if (query.statusGroup === 'IN_PROGRESS') return ['PENDING_PAYMENT', 'CONFIRMED'].includes(row.status);
    if (query.statusGroup === 'COMPLETED') return row.status === 'COMPLETED';
    if (query.statusGroup === 'CANCELLED') return row.status === 'CANCELLED';
    return true;
  });
  const priority = (row) =>
    row.action
      ? 0
      : row.status === 'CONFIRMED'
        ? 1
        : row.status === 'PENDING_PAYMENT'
          ? seller
            ? 2
            : 0
          : row.status === 'COMPLETED'
            ? 3
            : 4;
  selected.sort((a, b) => {
    const primary =
      query.sort === 'AMOUNT_DESC'
        ? b.amount - a.amount
        : query.sort === 'SERVICE_ASC'
          ? a.bookingStartAt - b.bookingStartAt
          : query.sort === 'NEWEST'
            ? 0
            : priority(a) - priority(b);
    return primary || b.createdAt - a.createdAt || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id);
  });
  return {
    facets,
    total: selected.length,
    ids: selected
      .slice((query.page - 1) * query.limit, query.page * query.limit)
      .map((row) => `${row.kind}:${row.id}`)
  };
}

beforeAll(async () => {
  assertFixtureDatabase();
  safe = true;
  for (const [key, name] of [
    ['buyer', 'Workspace buyer'],
    ['seller', 'Workspace seller'],
    ['outsider', 'Unrelated participant']
  ]) {
    await prisma.user.create({
      data: {
        id: ids[key],
        name,
        email: `${ids[key]}@example.test`,
        passwordHash: 'integration-only-not-login',
        status: 'ACTIVE'
      }
    });
  }
  await prisma.asset.create({
    data: {
      id: ids.asset,
      ownerId: ids.seller,
      name: 'Workspace shared resource',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Jakarta'
    }
  });
  slot = await prisma.assetAvailability.create({
    data: {
      assetId: ids.asset,
      startAt: new Date('2099-01-01'),
      endAt: new Date('2100-01-01'),
      status: 'AVAILABLE',
      priceAmount: 100000
    }
  });
  request = await prisma.serviceRequest.create({
    data: {
      buyerId: ids.buyer,
      title: 'Workspace request token',
      requestType: 'OTHER',
      startAt: new Date('2099-01-01'),
      endAt: new Date('2099-01-02')
    }
  });
  const states = [
    'CONFIRMED',
    'CONFIRMED',
    'CONFIRMED',
    'PENDING_PAYMENT',
    'COMPLETED',
    'CANCELLED',
    'CONFIRMED',
    'COMPLETED',
    'COMPLETED',
    'COMPLETED'
  ];
  for (let i = 0; i < states.length; i += 1) {
    const data = {
      buyerId: i === 9 ? ids.outsider : ids.buyer,
      vendorId: i === 9 ? ids.outsider : ids.seller,
      assetId: ids.asset,
      availabilityId: slot.id,
      bookingStartAt: new Date(i === 2 ? '2020-01-01' : '2099-01-01'),
      bookingEndAt: new Date(i === 2 ? '2020-01-02' : '2099-01-02'),
      unitPriceAmount: 100000,
      durationUnit: 'day',
      billableUnits: 1,
      specificationSnapshot: {},
      status: states[i],
      sellerAcknowledgedAt: [1, 2].includes(i) ? new Date('2026-01-01') : null,
      notes: `Workspace note ${i}`,
      createdAt: new Date(i >= 7 ? '2026-01-07' : `2026-01-0${i + 1}`)
    };
    const auction = await prisma.auction.create({
      data: {
        creatorId: data.buyerId,
        title: `Workspace auction ${i}`,
        auctionType: i === 6 ? 'FORWARD' : 'REVERSE',
        startAt: new Date('2026-01-01'),
        endAt: new Date('2026-01-02'),
        startingPrice: 1000000,
        serviceRequestId: request.id
      }
    });
    auctionIds.push(auction.id);
    const bid = await prisma.bid.create({
      data: { auctionId: auction.id, bidderId: data.vendorId, amount: 100000 }
    });
    bidIds.push(bid.id);
    const order = await prisma.order.create({
      data: {
        ...data,
        auctionId: auction.id,
        winningBidId: bid.id,
        serviceRequestId: request.id,
        orderType: i === 6 ? 'FORWARD_AUCTION' : 'REVERSE_AUCTION',
        durationUnit: 'auction',
        unitPriceAmount: 100000 + i * 100,
        amount: 100000 + i * 100
      }
    });
    const rental = await prisma.rentalOrder.create({
      data: { ...data, unitPriceAmount: 200000 + i * 100, priceAmount: 200000 + i * 100 }
    });
    rows.push(
      { ...order, kind: 'AUCTION', amount: Number(order.amount) },
      { ...rental, kind: 'RENTAL', amount: Number(rental.priceAmount) }
    );
  }
}, 30000);

afterAll(async () => {
  if (safe) {
    const users = Object.values(ids).filter((id) => id !== ids.asset);
    await prisma.payment.deleteMany({ where: { payerId: { in: users } } });
    await prisma.rentalOrder.deleteMany({ where: { assetId: ids.asset } });
    await prisma.order.deleteMany({ where: { auctionId: { in: auctionIds } } });
    await prisma.bid.deleteMany({ where: { id: { in: bidIds } } });
    await prisma.auction.deleteMany({ where: { id: { in: auctionIds } } });
    if (request) await prisma.serviceRequest.delete({ where: { id: request.id } });
    await prisma.assetAvailability.deleteMany({ where: { assetId: ids.asset } });
    await prisma.asset.deleteMany({ where: { id: ids.asset } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  }
  await prisma.$disconnect();
});

describe('workspace PostgreSQL compatibility', () => {
  const matrix = [];
  for (const role of ['BUYER', 'VENDOR'])
    for (const kind of ['ALL', 'AUCTION', 'RENTAL'])
      for (const sort of ['PRIORITY', 'NEWEST', 'SERVICE_ASC', 'AMOUNT_DESC'])
        for (const statusGroup of ['ALL', 'ACTION_REQUIRED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'])
          matrix.push([role, kind, sort, statusGroup]);
  it.each(matrix)(
    '%s %s %s %s preserves facets, ordering and page boundaries',
    async (role, kind, sort, statusGroup) => {
      const actor = auth(role);
      const seen = new Set();
      for (const page of [1, 2, 10]) {
        const query = { ...qDefault, kind, sort, statusGroup, page };
        const result = await workspace.list(actor, query);
        const oracle = expected(actor, query);
        const actualIds = result.items.map((item) => `${item.kind}:${(item.order || item.rental).id}`);
        expect(actualIds).toEqual(oracle.ids);
        expect(result.facets).toEqual(oracle.facets);
        expect(result.meta).toEqual({
          page,
          limit: 3,
          total: oracle.total,
          totalPages: Math.ceil(oracle.total / 3)
        });
        for (const id of actualIds) {
          expect(seen.has(id)).toBe(false);
          seen.add(id);
        }
      }
    }
  );
  it('fallback roles still see only their own orders, not the admin global list', async () => {
    const result = await workspace.list(auth('ADMIN'), { ...qDefault, limit: 24 });
    expect(result.meta.total).toBe(18);
  });
  it.each([
    'Workspace shared resource',
    'Workspace buyer',
    'Workspace seller',
    'Workspace note',
    'WORKSPACE AUCTION',
    'Workspace request token'
  ])('searches %s without leaking another participant', async (q) => {
    const result = await workspace.list(auth(), { ...qDefault, q, limit: 24 });
    expect(result.meta.total).toBe(q === 'WORKSPACE AUCTION' || q === 'Workspace request token' ? 9 : 18);
    for (const item of result.items) expect((item.order || item.rental).buyerId).toBe(ids.buyer);
  });
  it('UUID search matches exactly, and hostile search remains data', async () => {
    const own = rows[0];
    expect((await workspace.list(auth(), { ...qDefault, q: own.id })).meta.total).toBe(1);
    const foreign = rows.find((row) => row.buyerId === ids.outsider);
    expect((await workspace.list(auth(), { ...qDefault, q: foreign.id })).meta.total).toBe(0);
    expect((await workspace.list(auth(), { ...qDefault, q: "%' OR TRUE; --" })).meta.total).toBe(0);
  });
  it('retains contains wildcard semantics from Prisma ILIKE', async () => {
    expect((await workspace.list(auth(), { ...qDefault, q: '%' })).meta.total).toBe(18);
  });

  it('returns six details out of 2000 real PostgreSQL candidates and handles the last page', async () => {
    const marker = `workspace-volume-${randomUUID()}`;
    const bulk = Array.from({ length: 2000 }, () => ({
      id: randomUUID(),
      buyerId: ids.buyer,
      vendorId: ids.seller,
      assetId: ids.asset,
      availabilityId: slot.id,
      bookingStartAt: new Date('2099-01-01'),
      bookingEndAt: new Date('2099-01-02'),
      unitPriceAmount: 100000,
      durationUnit: 'day',
      billableUnits: 1,
      priceAmount: 100000,
      status: 'COMPLETED',
      notes: marker,
      specificationSnapshot: {},
      createdAt: new Date('2026-01-01')
    }));
    try {
      await prisma.rentalOrder.createMany({ data: bulk });
      const query = { ...qDefault, kind: 'RENTAL', q: marker, limit: 6, sort: 'NEWEST' };
      const first = await workspace.list(auth(), query);
      expect(first.items).toHaveLength(6);
      expect(first.meta).toEqual({ page: 1, limit: 6, total: 2000, totalPages: 334 });
      expect(first.facets).toEqual({
        all: 2000,
        actionRequired: 0,
        inProgress: 0,
        completed: 2000,
        cancelled: 0
      });
      const sortedIds = bulk.map((row) => row.id).sort();
      expect(first.items.map((item) => item.rental.id)).toEqual(sortedIds.slice(0, 6));
      const last = await workspace.list(auth(), { ...query, page: 334 });
      expect(last.items.map((item) => item.rental.id)).toEqual(sortedIds.slice(1998));
      expect((await workspace.list(auth(), { ...query, page: 335 })).items).toEqual([]);
    } finally {
      await prisma.rentalOrder.deleteMany({ where: { id: { in: bulk.map((row) => row.id) } } });
    }
  });

  it('keeps facets, page selection and details consistent if a writer changes status between reads', async () => {
    const target = rows.find((row) => row.kind === 'RENTAL' && row.status === 'PENDING_PAYMENT');
    const original = prisma.$transaction.bind(prisma);
    let changed = false;
    const spy = jest.spyOn(prisma, '$transaction').mockImplementation((callback, options) =>
      original(async (tx) => {
        const wrapped = new Proxy(tx, {
          get(client, property) {
            if (property !== '$queryRaw') return Reflect.get(client, property);
            return async (sql) => {
              const result = await client.$queryRaw(sql);
              if (!changed) {
                changed = true;
                await prisma.rentalOrder.update({ where: { id: target.id }, data: { status: 'CANCELLED' } });
              }
              return result;
            };
          }
        });
        return callback(wrapped);
      }, options)
    );
    try {
      const result = await workspace.list(auth(), {
        ...qDefault,
        kind: 'RENTAL',
        statusGroup: 'ACTION_REQUIRED'
      });
      expect(changed).toBe(true);
      expect(result.facets.actionRequired).toBe(1);
      expect(result.meta.total).toBe(1);
      expect(result.items[0].rental).toMatchObject({ id: target.id, status: 'PENDING_PAYMENT' });
    } finally {
      spy.mockRestore();
      await prisma.rentalOrder.update({ where: { id: target.id }, data: { status: 'PENDING_PAYMENT' } });
    }
  });
});

describe('payment target database boundary', () => {
  const invalid = [
    ['AUCTION_ORDER', 'NONE'],
    ['RENTAL_ORDER', 'NONE'],
    ['AUCTION_ORDER', 'BOTH'],
    ['RENTAL_ORDER', 'BOTH'],
    ['AUCTION_ORDER', 'RENTAL'],
    ['RENTAL_ORDER', 'AUCTION']
  ];
  function payload(targetType, shape) {
    return {
      payerId: ids.buyer,
      markedPaidById: ids.seller,
      simulationMode: 'MARK_AS_PAID',
      targetType,
      amount: 100000,
      status: 'PENDING',
      orderId: ['BOTH', 'AUCTION'].includes(shape) ? rows[0].id : null,
      rentalOrderId: ['BOTH', 'RENTAL'].includes(shape) ? rows[1].id : null
    };
  }
  it.each(invalid)('rejects INSERT with %s / %s at the database boundary', async (type, shape) => {
    await expect(prisma.payment.create({ data: payload(type, shape) })).rejects.toThrow(
      /payments_target_consistency_check/
    );
  });
  it.each(invalid)(
    'rejects UPDATE with %s / %s and leaves the original target intact',
    async (type, shape) => {
      const payment = await prisma.payment.create({ data: payload('AUCTION_ORDER', 'AUCTION') });
      try {
        const { orderId, rentalOrderId } = payload(type, shape);
        await expect(
          prisma.payment.update({
            where: { id: payment.id },
            data: { targetType: type, orderId, rentalOrderId }
          })
        ).rejects.toThrow(/payments_target_consistency_check/);
        expect(await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({
          targetType: 'AUCTION_ORDER',
          orderId: rows[0].id,
          rentalOrderId: null
        });
      } finally {
        await prisma.payment.delete({ where: { id: payment.id } });
      }
    }
  );
  it.each([
    ['AUCTION_ORDER', 'AUCTION'],
    ['RENTAL_ORDER', 'RENTAL']
  ])('accepts one correctly typed %s target', async (type, shape) => {
    const payment = await prisma.payment.create({ data: payload(type, shape) });
    await prisma.payment.delete({ where: { id: payment.id } });
  });
});
