const prisma = require('../../config/prisma');
const HttpError = require('../../utils/http-error');
const audit = require('../audit-logs/audit-log.service');
const { orderTrackingMode } = require('./tracking-policy');
const {
  targetField: field,
  scheduleInclude,
  assignedWhere,
  assignmentsOf,
  busyElsewhere,
  lockUnits,
  persistAssignments
} = require('./tracking-schedule');

const model = (type) => (type === 'RENTAL_ORDER' ? 'rentalOrder' : 'order');

async function sellerOrder(tx, target, auth, lock = false) {
  if (!auth.roles.includes('VENDOR')) throw new HttpError(403, 'Hanya Seller pesanan dapat menugaskan unit.');
  if (lock) {
    if (target.targetType === 'RENTAL_ORDER')
      await tx.$queryRaw`SELECT id FROM rental_orders WHERE id = ${target.targetId}::uuid AND vendor_id = ${auth.userId}::uuid FOR UPDATE`;
    else
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${target.targetId}::uuid AND vendor_id = ${auth.userId}::uuid FOR UPDATE`;
  }
  const order = await tx[model(target.targetType)].findUnique({
    where: { id: target.targetId },
    include: { asset: true, availability: true }
  });
  if (!order || order.vendorId !== auth.userId) throw new HttpError(404, 'Pesanan tidak ditemukan.');
  if (target.targetType === 'AUCTION_ORDER' && order.orderType !== 'REVERSE_AUCTION')
    throw new HttpError(409, 'Penugasan ini hanya untuk pesanan sewa dan lelang balik.');
  if (order.status !== 'CONFIRMED' || order.bookingEndAt <= new Date())
    throw new HttpError(409, 'Penugasan memerlukan pesanan berbayar yang belum berakhir.');
  if (orderTrackingMode(order) === 'NONE')
    throw new HttpError(409, 'Pesanan ini dibuat tanpa layanan pelacakan.');
  return order;
}

function unitScope(order) {
  return order.asset?.inventoryPoolId
    ? { inventoryPoolId: order.asset.inventoryPoolId, ownerId: order.vendorId }
    : { id: order.assetId, ownerId: order.vendorId };
}

async function candidates(auth, target, query) {
  const order = await sellerOrder(prisma, target, auth);
  const where = { retiredAt: null, asset: { is: unitScope(order) } };
  const [total, units] = await prisma.$transaction([
    prisma.trackingUnit.count({ where }),
    prisma.trackingUnit.findMany({
      where,
      include: scheduleInclude,
      orderBy: { label: 'asc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit
    })
  ]);
  return {
    requiredQuantity: order.quantity ?? 1,
    items: units.map((unit) => ({
      id: unit.id,
      label: unit.label,
      selected: assignmentsOf(unit).some(
        (assignment) => assignment.targetType === target.targetType && assignment.targetId === target.targetId
      ),
      selectable: !busyElsewhere(unit, target, order),
      reason: busyElsewhere(unit, target, order)
        ? 'Bertabrakan dengan jadwal pesanan lain atau waktu persiapannya.'
        : null
    })),
    meta: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) }
  };
}

// Assignment names are history, not eligibility or live coordinates.
async function assigned(auth, target, query) {
  if (!auth.roles.includes('VENDOR'))
    throw new HttpError(403, 'Hanya Seller pesanan dapat melihat penugasan ini.');
  const order = await prisma[model(target.targetType)].findUnique({ where: { id: target.targetId } });
  if (!order || order.vendorId !== auth.userId) throw new HttpError(404, 'Pesanan tidak ditemukan.');
  if (target.targetType === 'AUCTION_ORDER' && order.orderType !== 'REVERSE_AUCTION')
    throw new HttpError(409, 'Penugasan ini hanya untuk pesanan sewa dan lelang balik.');
  const offered = orderTrackingMode(order) === 'SIMULATED';
  const where = assignedWhere(target);
  const [total, items] = offered
    ? await prisma.$transaction([
        prisma.trackingUnit.count({ where }),
        prisma.trackingUnit.findMany({
          where,
          select: { id: true, label: true },
          orderBy: [{ label: 'asc' }, { id: 'asc' }],
          skip: (query.page - 1) * query.limit,
          take: query.limit
        })
      ])
    : [0, []];
  return {
    requiredQuantity: order.quantity ?? 1,
    canChange: offered && order.status === 'CONFIRMED' && order.bookingStartAt > new Date(),
    items,
    meta: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) }
  };
}

// Called inside readiness's transaction: assignment and acknowledgement succeed or roll back together.
async function assignForReadiness(tx, auth, target, ids, existing) {
  const required = orderTrackingMode(existing) === 'SIMULATED';
  if (ids === undefined && !required) return;
  const order = await sellerOrder(tx, target, auth, true);
  if (ids === undefined && order.sellerAcknowledgedAt) return;
  if (!Array.isArray(ids) || ids.length !== (order.quantity ?? 1) || new Set(ids).size !== ids.length)
    throw new HttpError(400, `Pilih tepat ${order.quantity ?? 1} unit pelacakan yang berbeda.`);
  const current = await tx.trackingUnit.findMany({
    where: { retiredAt: null, ...assignedWhere(target) },
    select: { id: true }
  });
  await lockUnits(tx, [...ids, ...current.map((unit) => unit.id)]);
  const units = await tx.trackingUnit.findMany({
    where: { id: { in: ids }, retiredAt: null, asset: { is: unitScope(order) } },
    include: scheduleInclude
  });
  if (units.length !== ids.length || units.some((unit) => busyElsewhere(unit, target, order)))
    throw new HttpError(
      409,
      'Unit tidak tersedia atau tidak berasal dari stok pesanan ini. Muat ulang pilihan.'
    );
  const changed = current.length !== ids.length || current.some((unit) => !ids.includes(unit.id));
  if (!changed) return;
  if (order.bookingStartAt <= new Date() && current.some((unit) => !ids.includes(unit.id)))
    throw new HttpError(409, 'Unit pesanan yang sedang berjalan tidak boleh diganti.');
  await tx.trackingAssignment.deleteMany({
    where: { [field(target.targetType)]: target.targetId, unitId: { notIn: ids } }
  });
  await tx.trackingUnit.updateMany({
    where: { [field(target.targetType)]: target.targetId, id: { notIn: ids } },
    data: { orderId: null, rentalOrderId: null }
  });
  await persistAssignments(tx, units, target);
  await audit.create(
    {
      actorId: auth.userId,
      actorRole: 'VENDOR',
      action: 'TRACKING_ORDER_UNITS_ASSIGNED',
      entityType: target.targetType,
      entityId: target.targetId,
      metadata: { unitIds: ids, source: 'SIMULATED' }
    },
    tx
  );
}

module.exports = { candidates, assigned, assignForReadiness };
