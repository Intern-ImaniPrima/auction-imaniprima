const HttpError = require('../../utils/http-error');

const targetField = (type) => (type === 'RENTAL_ORDER' ? 'rentalOrderId' : 'orderId');
const orderRelations = {
  order: { include: { availability: true } },
  rentalOrder: { include: { availability: true } }
};
const scheduleInclude = { ...orderRelations, assignments: { include: orderRelations } };

function assignmentsOf(unit) {
  // Legacy pointers are a fallback only, never a second source after a schedule was created.
  const rows = unit.assignments?.length ? unit.assignments : [unit];
  return rows.flatMap((row) => {
    if (row.rentalOrder)
      return [{ targetType: 'RENTAL_ORDER', targetId: row.rentalOrder.id, order: row.rentalOrder }];
    if (row.order) return [{ targetType: 'AUCTION_ORDER', targetId: row.order.id, order: row.order }];
    return [];
  });
}

function assignedWhere(target) {
  const where = { [targetField(target.targetType)]: target.targetId };
  return { OR: [{ assignments: { some: where } }, { assignments: { none: {} }, ...where }] };
}

function occupiedInterval(order) {
  return {
    start: +order.bookingStartAt - (order.availability?.bufferBeforeMinutes ?? 0) * 60000,
    end: +order.bookingEndAt + (order.availability?.bufferAfterMinutes ?? 0) * 60000
  };
}

function busyElsewhere(unit, target, destination, now = new Date()) {
  const requested = occupiedInterval(destination);
  return assignmentsOf(unit).some(({ targetType, targetId, order }) => {
    if (target.targetType === targetType && target.targetId === targetId) return false;
    const interval = occupiedInterval(order);
    return (
      order.status === 'CONFIRMED' &&
      interval.end > +now &&
      interval.start < requested.end &&
      interval.end > requested.start
    );
  });
}

async function lockUnits(tx, ids) {
  for (const id of [...new Set(ids)].sort())
    await tx.$queryRaw`SELECT id FROM tracking_units WHERE id = ${id}::uuid FOR UPDATE`;
}

async function persistAssignments(tx, units, target) {
  // Preserve legacy history before clearing its old, single-order pointer.
  const data = units.flatMap((unit) => [
    ...(unit.assignments?.length ? [] : assignmentsOf(unit)).map((previous) => ({
      unitId: unit.id,
      [targetField(previous.targetType)]: previous.targetId
    })),
    { unitId: unit.id, [targetField(target.targetType)]: target.targetId }
  ]);
  await tx.trackingAssignment.createMany({
    data,
    skipDuplicates: true
  });
  await tx.trackingUnit.updateMany({
    where: { id: { in: units.map((unit) => unit.id) } },
    data: { orderId: null, rentalOrderId: null }
  });
}

async function assertTrackingReschedule(tx, target, destination) {
  const units = await tx.trackingUnit.findMany({ where: assignedWhere(target), select: { id: true } });
  if (!units.length) return;
  await lockUnits(
    tx,
    units.map((unit) => unit.id)
  );
  const current = await tx.trackingUnit.findMany({
    where: { id: { in: units.map((unit) => unit.id) } },
    include: scheduleInclude
  });
  if (current.some((unit) => unit.retiredAt || busyElsewhere(unit, target, destination)))
    throw new HttpError(
      409,
      'Unit pelacakan sudah ditugaskan pada jadwal baru. Pilih unit lain sebelum mengubah jadwal. Pesanan tetap pada jadwal semula.'
    );
}

module.exports = {
  targetField,
  scheduleInclude,
  assignmentsOf,
  assignedWhere,
  occupiedInterval,
  busyElsewhere,
  lockUnits,
  persistAssignments,
  assertTrackingReschedule
};
