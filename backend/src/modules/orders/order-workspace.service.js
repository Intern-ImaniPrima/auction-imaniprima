const prisma = require('../../config/prisma');
const { rentalInclude, serializeRentalOrder } = require('../rentals/rental.serializer');
const { orderInclude, serializeOrder } = require('./order.serializer');
const { candidatesQuery, pageQuery, facetsQuery } = require('./order-workspace.query');

async function list(auth, query) {
  const page = query.page || 1;
  const limit = query.limit || 6;
  const candidates = candidatesQuery(auth, query, new Date());

  // Keep counts, page membership and hydrated details on the same read snapshot.
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const [counts] = await tx.$queryRaw(facetsQuery(candidates));
      const facets = Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, Number(value)]));
      const total =
        {
          ACTION_REQUIRED: facets.actionRequired,
          IN_PROGRESS: facets.inProgress,
          COMPLETED: facets.completed,
          CANCELLED: facets.cancelled
        }[query.statusGroup] ?? facets.all;
      const selected = await tx.$queryRaw(pageQuery(candidates, auth, { ...query, page, limit }));
      const orderIds = selected.filter((item) => item.kind === 'AUCTION').map((item) => item.id);
      const rentalIds = selected.filter((item) => item.kind === 'RENTAL').map((item) => item.id);
      const orders = orderIds.length
        ? await tx.order.findMany({ where: { id: { in: orderIds } }, include: orderInclude })
        : [];
      const rentals = rentalIds.length
        ? await tx.rentalOrder.findMany({ where: { id: { in: rentalIds } }, include: rentalInclude })
        : [];
      const byId = new Map([
        ...orders.map((order) => [
          `AUCTION:${order.id}`,
          { kind: 'AUCTION', order: serializeOrder(order, auth) }
        ]),
        ...rentals.map((rental) => [
          `RENTAL:${rental.id}`,
          { kind: 'RENTAL', rental: serializeRentalOrder(rental, auth) }
        ])
      ]);
      return {
        items: selected.map((item) => byId.get(`${item.kind}:${item.id}`)),
        meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
        facets
      };
    },
    { isolationLevel: 'RepeatableRead', timeout: 15000 }
  );
}

module.exports = { list };
