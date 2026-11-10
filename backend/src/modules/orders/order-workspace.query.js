const { Prisma } = require('@prisma/client');
const ROLES = require('../../constants/roles');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function participantScope(auth) {
  if (auth.roles.includes(ROLES.VENDOR)) return Prisma.sql`t.vendor_id = ${auth.userId}::uuid`;
  if (auth.roles.includes(ROLES.BUYER)) return Prisma.sql`t.buyer_id = ${auth.userId}::uuid`;
  return Prisma.sql`(t.buyer_id = ${auth.userId}::uuid OR t.vendor_id = ${auth.userId}::uuid)`;
}

function searchScope(q, rental) {
  if (!q) return Prisma.sql`TRUE`;
  const pattern = `%${q}%`;
  const filters = [
    Prisma.sql`t.notes ILIKE ${pattern}`,
    Prisma.sql`EXISTS (SELECT 1 FROM assets a WHERE a.id = t.asset_id AND a.name ILIKE ${pattern})`,
    Prisma.sql`EXISTS (SELECT 1 FROM users u WHERE u.id = t.buyer_id AND u.name ILIKE ${pattern})`,
    Prisma.sql`EXISTS (SELECT 1 FROM users u WHERE u.id = t.vendor_id AND u.name ILIKE ${pattern})`
  ];
  if (!rental) {
    filters.push(
      Prisma.sql`EXISTS (SELECT 1 FROM auctions a WHERE a.id = t.auction_id AND a.title ILIKE ${pattern})`,
      Prisma.sql`EXISTS (SELECT 1 FROM service_requests s WHERE s.id = t.service_request_id AND s.title ILIKE ${pattern})`
    );
  }
  if (UUID_PATTERN.test(q)) filters.push(Prisma.sql`t.id = ${q}::uuid`);
  return Prisma.sql`(${Prisma.join(filters, ' OR ')})`;
}

function sourceQuery(auth, query, now, rental) {
  const sellerView = auth.roles.includes(ROLES.VENDOR);
  const source = rental ? Prisma.sql`rental_orders` : Prisma.sql`orders`;
  const amount = rental ? Prisma.sql`t.price_amount` : Prisma.sql`t.amount`;
  const readiness = rental
    ? Prisma.sql`t.seller_acknowledged_at IS NULL`
    : Prisma.sql`(t.order_type = 'REVERSE_AUCTION' AND t.seller_acknowledged_at IS NULL)`;
  const action = sellerView
    ? Prisma.sql`(t.status::text = 'CONFIRMED' AND
        (t.booking_end_at IS NULL OR t.booking_end_at <= ${now} OR ${readiness}))`
    : Prisma.sql`t.status::text = 'PENDING_PAYMENT'`;
  return Prisma.sql`
    SELECT t.id, ${rental ? 'RENTAL' : 'AUCTION'}::text AS kind, t.status::text AS status,
      ${amount} AS amount, t.booking_start_at, t.created_at, ${action} AS action_required
    FROM ${source} t
    WHERE ${participantScope(auth)} AND ${searchScope(query.q, rental)}
  `;
}

function candidatesQuery(auth, query, now) {
  const sources = [];
  if (query.kind !== 'RENTAL') sources.push(sourceQuery(auth, query, now, false));
  if (query.kind !== 'AUCTION') sources.push(sourceQuery(auth, query, now, true));
  return Prisma.sql`WITH candidates AS (${Prisma.join(sources, ' UNION ALL ')})`;
}

function facetsQuery(candidates) {
  return Prisma.sql`${candidates}
    SELECT COUNT(*) AS "all",
      COUNT(*) FILTER (WHERE action_required) AS "actionRequired",
      COUNT(*) FILTER (WHERE status IN ('PENDING_PAYMENT', 'CONFIRMED')) AS "inProgress",
      COUNT(*) FILTER (WHERE status = 'COMPLETED') AS "completed",
      COUNT(*) FILTER (WHERE status = 'CANCELLED') AS "cancelled"
    FROM candidates
  `;
}

function pageQuery(candidates, auth, query) {
  const filter =
    {
      ACTION_REQUIRED: Prisma.sql`action_required`,
      IN_PROGRESS: Prisma.sql`status IN ('PENDING_PAYMENT', 'CONFIRMED')`,
      COMPLETED: Prisma.sql`status = 'COMPLETED'`,
      CANCELLED: Prisma.sql`status = 'CANCELLED'`
    }[query.statusGroup] ?? Prisma.sql`TRUE`;
  const sort =
    {
      NEWEST: Prisma.sql`created_at DESC`,
      SERVICE_ASC: Prisma.sql`booking_start_at ASC NULLS LAST, created_at DESC`,
      AMOUNT_DESC: Prisma.sql`amount DESC, created_at DESC`
    }[query.sort] ??
    Prisma.sql`
    CASE WHEN action_required THEN 0 WHEN status = 'CONFIRMED' THEN 1
      WHEN status = 'PENDING_PAYMENT' THEN ${auth.roles.includes(ROLES.VENDOR) ? 2 : 0}
      WHEN status = 'COMPLETED' THEN 3 ELSE 4 END, created_at DESC`;
  return Prisma.sql`${candidates}
    SELECT id, kind FROM candidates WHERE ${filter}
    ORDER BY ${sort}, kind ASC, id ASC
    LIMIT ${query.limit} OFFSET ${BigInt(query.page - 1) * BigInt(query.limit)}
  `;
}

module.exports = { candidatesQuery, facetsQuery, pageQuery };
