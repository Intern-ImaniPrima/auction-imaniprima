const prisma = require('../../config/prisma');
const { ORDER_STATUSES, ORDER_TYPES } = require('../../constants/orders');
const ROLES = require('../../constants/roles');
const { rentalInclude, serializeRentalOrder } = require('../rentals/rental.serializer');
const { orderInclude, serializeOrder } = require('./order.serializer');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function participantWhere(auth) {
  if (auth.roles.includes(ROLES.VENDOR)) return { vendorId: auth.userId };
  if (auth.roles.includes(ROLES.BUYER)) return { buyerId: auth.userId };
  return { OR: [{ buyerId: auth.userId }, { vendorId: auth.userId }] };
}

function withSearch(participant, query, searchFilters) {
  if (!query.q) return participant;

  const contains = { contains: query.q, mode: 'insensitive' };
  const filters = searchFilters(contains);
  if (UUID_PATTERN.test(query.q)) filters.push({ id: query.q });

  return { AND: [participant, { OR: filters }] };
}

function buildOrderWhere(auth, query) {
  return withSearch(participantWhere(auth), query, (contains) => [
    { notes: contains },
    { auction: { is: { title: contains } } },
    { asset: { is: { name: contains } } },
    { serviceRequest: { is: { title: contains } } },
    { buyer: { is: { name: contains } } },
    { vendor: { is: { name: contains } } }
  ]);
}

function buildRentalWhere(auth, query) {
  return withSearch(participantWhere(auth), query, (contains) => [
    { notes: contains },
    { asset: { is: { name: contains } } },
    { buyer: { is: { name: contains } } },
    { vendor: { is: { name: contains } } }
  ]);
}

function actionRequired(item, sellerView, now) {
  if (!sellerView) return item.status === ORDER_STATUSES.PENDING_PAYMENT;
  if (item.status !== ORDER_STATUSES.CONFIRMED) return false;
  if (!item.bookingEndAt) return true;
  return item.bookingEndAt.getTime() <= now.getTime();
}

function normalizeOrder(order, sellerView, now) {
  return {
    kind: 'AUCTION',
    entity: order,
    status: order.status,
    amount: Number(order.amount),
    startAt: order.bookingStartAt,
    createdAt: order.createdAt,
    actionRequired:
      (sellerView &&
        order.orderType === ORDER_TYPES.REVERSE_AUCTION &&
        order.status === ORDER_STATUSES.CONFIRMED &&
        !order.sellerAcknowledgedAt) ||
      actionRequired(order, sellerView, now)
  };
}

function normalizeRental(rental, sellerView, now) {
  return {
    kind: 'RENTAL',
    entity: rental,
    status: rental.status,
    amount: Number(rental.priceAmount),
    startAt: rental.bookingStartAt,
    createdAt: rental.createdAt,
    actionRequired:
      (sellerView && rental.status === ORDER_STATUSES.CONFIRMED && !rental.sellerAcknowledgedAt) ||
      actionRequired(rental, sellerView, now)
  };
}

function matchesStatusGroup(item, statusGroup) {
  if (statusGroup === 'ACTION_REQUIRED') return item.actionRequired;
  if (statusGroup === 'IN_PROGRESS') {
    return [ORDER_STATUSES.PENDING_PAYMENT, ORDER_STATUSES.CONFIRMED].includes(item.status);
  }
  if (statusGroup === 'COMPLETED') return item.status === ORDER_STATUSES.COMPLETED;
  if (statusGroup === 'CANCELLED') return item.status === ORDER_STATUSES.CANCELLED;
  return true;
}

function priority(item, sellerView) {
  if (item.actionRequired) return 0;
  if (item.status === ORDER_STATUSES.CONFIRMED) return 1;
  if (item.status === ORDER_STATUSES.PENDING_PAYMENT) return sellerView ? 2 : 0;
  if (item.status === ORDER_STATUSES.COMPLETED) return 3;
  return 4;
}

function sortItems(items, sort, sellerView) {
  return [...items].sort((left, right) => {
    if (sort === 'SERVICE_ASC') {
      const leftStart = left.startAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
      const rightStart = right.startAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
      return leftStart - rightStart || right.createdAt.getTime() - left.createdAt.getTime();
    }
    if (sort === 'AMOUNT_DESC') {
      return right.amount - left.amount || right.createdAt.getTime() - left.createdAt.getTime();
    }
    if (sort === 'NEWEST') return right.createdAt.getTime() - left.createdAt.getTime();

    const priorityDifference = priority(left, sellerView) - priority(right, sellerView);
    return priorityDifference || right.createdAt.getTime() - left.createdAt.getTime();
  });
}

async function list(auth, query) {
  const page = query.page || 1;
  const limit = query.limit || 6;
  const now = new Date();
  const sellerView = auth.roles.includes(ROLES.VENDOR);
  const [orders, rentals] = await Promise.all([
    query.kind === 'RENTAL'
      ? Promise.resolve([])
      : prisma.order.findMany({ where: buildOrderWhere(auth, query), include: orderInclude }),
    query.kind === 'AUCTION'
      ? Promise.resolve([])
      : prisma.rentalOrder.findMany({
          where: buildRentalWhere(auth, query),
          include: rentalInclude
        })
  ]);
  const allItems = [
    ...orders.map((order) => normalizeOrder(order, sellerView, now)),
    ...rentals.map((rental) => normalizeRental(rental, sellerView, now))
  ];
  const facets = {
    all: allItems.length,
    actionRequired: allItems.filter((item) => item.actionRequired).length,
    inProgress: allItems.filter((item) =>
      [ORDER_STATUSES.PENDING_PAYMENT, ORDER_STATUSES.CONFIRMED].includes(item.status)
    ).length,
    completed: allItems.filter((item) => item.status === ORDER_STATUSES.COMPLETED).length,
    cancelled: allItems.filter((item) => item.status === ORDER_STATUSES.CANCELLED).length
  };
  const filtered = allItems.filter((item) => matchesStatusGroup(item, query.statusGroup));
  const sorted = sortItems(filtered, query.sort, sellerView);
  const items = sorted.slice((page - 1) * limit, page * limit);

  return {
    items: items.map((item) =>
      item.kind === 'AUCTION'
        ? { kind: item.kind, order: serializeOrder(item.entity) }
        : { kind: item.kind, rental: serializeRentalOrder(item.entity) }
    ),
    meta: {
      page,
      limit,
      total: filtered.length,
      totalPages: Math.ceil(filtered.length / limit)
    },
    facets
  };
}

module.exports = {
  buildOrderWhere,
  buildRentalWhere,
  list,
  matchesStatusGroup,
  sortItems
};
