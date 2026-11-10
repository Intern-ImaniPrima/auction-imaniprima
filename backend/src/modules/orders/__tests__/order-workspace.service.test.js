jest.mock('../../../config/prisma', () => ({ $transaction: jest.fn() }));
jest.mock('../order.serializer', () => ({ orderInclude: {}, serializeOrder: (order) => order }));
jest.mock('../../rentals/rental.serializer', () => ({
  rentalInclude: {},
  serializeRentalOrder: (rental) => rental
}));

const prisma = require('../../../config/prisma');
const workspace = require('../order-workspace.service');
const { candidatesQuery, pageQuery, facetsQuery } = require('../order-workspace.query');
const buyer = { userId: '11111111-1111-4111-8111-111111111111', roles: ['BUYER'] };
const seller = { userId: '22222222-2222-4222-8222-222222222222', roles: ['VENDOR'] };
const now = new Date('2026-10-30T00:00Z');
const query = { kind: 'ALL', statusGroup: 'ALL', sort: 'PRIORITY', page: 1, limit: 6 };
let tx;

beforeEach(() => {
  jest.clearAllMocks();
  tx = {
    $executeRaw: jest.fn().mockResolvedValue(0),
    $queryRaw: jest.fn(),
    order: { findMany: jest.fn().mockResolvedValue([]) },
    rentalOrder: { findMany: jest.fn().mockResolvedValue([]) }
  };
  prisma.$transaction.mockImplementation((callback) => callback(tx));
});

it('hydrates only selected IDs and preserves database ordering across both kinds', async () => {
  tx.$queryRaw
    .mockResolvedValueOnce([
      {
        all: 2000n,
        actionRequired: 2n,
        inProgress: 1000n,
        completed: 900n,
        cancelled: 100n
      }
    ])
    .mockResolvedValueOnce([
      { kind: 'RENTAL', id: 'r2' },
      { kind: 'AUCTION', id: 'a1' },
      { kind: 'RENTAL', id: 'r1' }
    ]);
  tx.order.findMany.mockResolvedValue([{ id: 'a1' }]);
  tx.rentalOrder.findMany.mockResolvedValue([{ id: 'r1' }, { id: 'r2' }]);
  const result = await workspace.list(seller, { ...query, page: 2, limit: 3 });
  expect(tx.order.findMany).toHaveBeenCalledWith({ where: { id: { in: ['a1'] } }, include: {} });
  expect(tx.rentalOrder.findMany).toHaveBeenCalledWith({ where: { id: { in: ['r2', 'r1'] } }, include: {} });
  expect(result.items).toEqual([
    { kind: 'RENTAL', rental: { id: 'r2' } },
    { kind: 'AUCTION', order: { id: 'a1' } },
    { kind: 'RENTAL', rental: { id: 'r1' } }
  ]);
  expect(result.meta).toEqual({ page: 2, limit: 3, total: 2000, totalPages: 667 });
  expect(result.facets).toEqual({
    all: 2000,
    actionRequired: 2,
    inProgress: 1000,
    completed: 900,
    cancelled: 100
  });
  expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
    isolationLevel: 'RepeatableRead',
    timeout: 15000
  });
  expect(tx.$executeRaw).toHaveBeenCalledWith(['SET TRANSACTION READ ONLY']);
  expect(tx.$queryRaw.mock.calls[1][0].values).toContain(3n);
});

it.each([
  ['ACTION_REQUIRED', 2],
  ['IN_PROGRESS', 10],
  ['COMPLETED', 7],
  ['CANCELLED', 3],
  ['ALL', 20]
])('returns full facets but filtered total for %s, even on an empty page', async (statusGroup, total) => {
  tx.$queryRaw
    .mockResolvedValueOnce([
      {
        all: 20n,
        actionRequired: 2n,
        inProgress: 10n,
        completed: 7n,
        cancelled: 3n
      }
    ])
    .mockResolvedValueOnce([]);
  const result = await workspace.list(buyer, { ...query, statusGroup, page: 100 });
  expect(result.meta.total).toBe(total);
  expect(result.facets.all).toBe(20);
  expect(result.items).toEqual([]);
  expect(tx.order.findMany).not.toHaveBeenCalled();
  expect(tx.rentalOrder.findMany).not.toHaveBeenCalled();
});

it('propagates query failures without a second nontransactional fallback', async () => {
  tx.$queryRaw.mockRejectedValue(new Error('database unavailable'));
  await expect(workspace.list(buyer, query)).rejects.toThrow('database unavailable');
  expect(tx.order.findMany).not.toHaveBeenCalled();
});

it.each([buyer, seller, { ...buyer, roles: ['ADMIN'] }])(
  'binds ownership and hostile search text',
  (actor) => {
    const q = "%' OR TRUE; --";
    const sql = candidatesQuery(actor, { ...query, q }, now);
    expect(sql.text).not.toContain(q);
    expect(sql.text).not.toContain(actor.userId);
    expect(sql.values).toContain(`%${q}%`);
    expect(sql.values).toContain(actor.userId);
    expect(sql.text).toContain('AND');
    if (actor.roles.includes('VENDOR')) expect(sql.text).toContain('t.vendor_id =');
    else if (actor.roles.includes('BUYER')) expect(sql.text).toContain('t.buyer_id =');
    else expect(sql.text).toContain('OR t.vendor_id =');
  }
);

it.each(['RENTAL', 'AUCTION'])('queries only the selected %s kind', (kind) => {
  const sql = candidatesQuery(buyer, { ...query, kind, q: buyer.userId }, now);
  expect(sql.text).not.toContain('UNION ALL');
  expect(sql.text).toContain(kind === 'RENTAL' ? 'FROM rental_orders t' : 'FROM orders t');
  expect(sql.text).toContain('t.id =');
  expect(sql.values).toContain(buyer.userId);
});

it('keeps readiness seller-only and excludes forward orders from readiness checks', () => {
  const vendorSql = candidatesQuery(seller, query, now);
  expect(vendorSql.text).toContain("t.order_type = 'REVERSE_AUCTION'");
  expect(vendorSql.text).toContain('seller_acknowledged_at IS NULL');
  expect(vendorSql.values).toContain(now);
  expect(candidatesQuery(buyer, query, now).text).not.toContain('seller_acknowledged_at');
});

it('facets ignore statusGroup and pagination, while page sorting has deterministic ties', () => {
  const candidates = candidatesQuery(buyer, query, now);
  const facets = facetsQuery(candidates);
  expect(facets.text).not.toContain('LIMIT');
  expect(facets.text).toContain('COUNT(*)');
  for (const sort of ['NEWEST', 'SERVICE_ASC', 'AMOUNT_DESC', 'PRIORITY']) {
    const sql = pageQuery(candidates, buyer, { ...query, sort, page: 4 });
    expect(sql.text).toContain('kind ASC, id ASC');
    expect(sql.text).toContain('LIMIT');
    expect(sql.values).toContain(18n);
  }
});
