const prisma = require('../../config/prisma');
const { Prisma } = require('@prisma/client');
const HttpError = require('../../utils/http-error');
const { isAdmin } = require('../../utils/authorization');
const { assertSellerEligible } = require('../marketplace-config/marketplace-policy.service');
const { publicListingWhere } = require('../marketplace-config/booking-eligibility.service');
const config = require('../marketplace-config/marketplace-config.service');
const audit = require('../audit-logs/audit-log.service');
const { isRetryableTransactionError } = require('../../utils/transaction-lock');
const { simulatedPosition } = require('./simulated-position');
const notificationService = require('../notifications/notification.service');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const { quantityOf } = require('../../utils/rental-quantity');
const { inventoryMembers } = require('../inventory-pools/inventory-members');
const { LOCATION_MODES } = require('../assets/listing-location');
const { orderTrackingMode } = require('./tracking-policy');
const {
  scheduleInclude,
  assignmentsOf,
  assignedWhere,
  busyElsewhere,
  persistAssignments
} = require('./tracking-schedule');

const unitInclude = {
  ...scheduleInclude,
  asset: {
    select: {
      id: true,
      ownerId: true,
      name: true,
      inventoryPoolId: true,
      totalQuantity: true,
      metadata: true,
      category: { select: { id: true, name: true, slug: true, trackingEnabled: true } }
    }
  }
};
const relation = (type) => (type === 'AUCTION_ORDER' ? 'order' : 'rentalOrder');
const field = (type) => (type === 'AUCTION_ORDER' ? 'orderId' : 'rentalOrderId');

function scheduledTargets(unit, now = new Date()) {
  return assignmentsOf(unit)
    .filter(({ order }) => order.status === 'CONFIRMED' && order.bookingEndAt > now)
    .sort((a, b) => +a.order.bookingStartAt - +b.order.bookingStartAt)
    .map(({ targetType, targetId, order }) => ({
      targetType,
      targetId,
      startAt: order.bookingStartAt,
      endAt: order.bookingEndAt
    }));
}
function targetOf(unit, now = new Date()) {
  const next = scheduledTargets(unit, now)[0];
  return next ? { targetType: next.targetType, targetId: next.targetId } : null;
}
function assertOwner(unit, auth) {
  if (!unit || unit.retiredAt || unit.asset.ownerId !== auth.userId)
    throw new HttpError(404, 'Unit pelacakan tidak ditemukan.');
}
function serialize(unit, now, publicView = false) {
  return {
    id: unit.id,
    assetId: unit.assetId,
    asset: { id: unit.asset.id, name: unit.asset.name, category: unit.asset.category },
    ...simulatedPosition(unit, now, publicView),
    ...(!publicView
      ? {
          label: unit.label,
          catalogVisible: unit.catalogVisible,
          assignment: targetOf(unit, now),
          scheduledAssignments: scheduledTargets(unit, now),
          routeCoordinates: unit.routeCoordinates,
          durationSeconds: unit.durationSeconds
        }
      : {})
  };
}
async function transaction(operation, options) {
  try {
    return await prisma.$transaction(operation, options);
  } catch (error) {
    if (error.code === 'P2002') throw new HttpError(409, 'Nama unit pelacakan sudah digunakan.');
    if (isRetryableTransactionError(error))
      throw new HttpError(409, 'Pelacakan sedang diperbarui. Coba kembali.');
    throw error;
  }
}
async function log(tx, auth, unit, action) {
  await audit.create(
    {
      actorId: auth.userId,
      actorRole: auth.roles[0],
      action,
      entityType: 'TrackingUnit',
      entityId: unit.id,
      metadata: {
        assetId: unit.assetId,
        source: 'SIMULATED',
        catalogVisible: unit.catalogVisible,
        assignment: targetOf(unit)
      }
    },
    tx
  );
}

// Stock decides what is free, not the markers: a listing (or shared pool) whose units are all
// reserved, under maintenance or blocked right now shows no marker as available in the catalog,
// even when some of those bookings carry no tracking unit.
async function fullyOccupiedAssetIds(client, now) {
  const candidates = await client.asset.findMany({
    where: { trackingUnits: { some: { retiredAt: null, catalogVisible: true } } },
    select: {
      id: true,
      totalQuantity: true,
      inventoryPoolId: true,
      inventoryPool: { select: { totalQuantity: true } }
    }
  });
  if (!candidates.length) return [];
  const targets = await inventoryMembers(client, candidates);
  const members = [...targets.keys()];
  const [reserved, maintenance, blocked] = await Promise.all([
    client.assetAvailability.findMany({
      where: {
        assetId: { in: members },
        status: 'RESERVED',
        occupiedStartAt: { lte: now },
        occupiedEndAt: { gt: now }
      },
      select: { assetId: true, quantity: true }
    }),
    client.inventoryMaintenance.findMany({
      where: { assetId: { in: members }, status: 'ACTIVE', startAt: { lte: now }, endAt: { gt: now } },
      select: { assetId: true, quantity: true }
    }),
    client.assetAvailability.findMany({
      where: {
        assetId: { in: candidates.map((asset) => asset.id) },
        status: 'BLOCKED',
        startAt: { lte: now },
        endAt: { gt: now }
      },
      select: { assetId: true }
    })
  ]);
  const used = new Map();
  for (const row of [...reserved, ...maintenance]) {
    for (const id of targets.get(row.assetId) || [])
      used.set(id, (used.get(id) || 0) + quantityOf(row.quantity));
  }
  const blockedIds = new Set(blocked.map((row) => row.assetId));
  return candidates
    .filter(
      (asset) =>
        blockedIds.has(asset.id) ||
        (used.get(asset.id) || 0) >= quantityOf(asset.inventoryPool?.totalQuantity ?? asset.totalQuantity)
    )
    .map((asset) => asset.id);
}

// A unit in use sits where its renter is; even the coarse catalog grid would show that.
function notInUse(now) {
  const activeSchedule = { status: 'CONFIRMED', bookingStartAt: { lte: now }, bookingEndAt: { gt: now } };
  return [
    {
      assignments: {
        none: { OR: [{ rentalOrder: { is: activeSchedule } }, { order: { is: activeSchedule } }] }
      }
    },
    {
      OR: [
        { assignments: { some: {} } },
        {
          AND: [{ NOT: { rentalOrder: { is: activeSchedule } } }, { NOT: { order: { is: activeSchedule } } }]
        }
      ]
    }
  ];
}

async function list(auth, query, view = 'catalog') {
  const where = { retiredAt: null };
  const asset = {};
  if (view === 'catalog') {
    asset.locationMode = LOCATION_MODES.MOVING;
    Object.assign(asset, publicListingWhere(await config.ensureConfig()));
    asset.category = { is: { ...asset.category.is, trackingEnabled: true } };
    where.catalogVisible = true;
    where.AND = notInUse(new Date());
    where.AND.push({
      OR: [
        { asset: { is: { metadata: { path: ['tracking', 'mode'], equals: 'SIMULATED' } } } },
        { asset: { is: { metadata: { path: ['tracking', 'mode'], equals: Prisma.AnyNull } } } }
      ]
    });
  } else if (view !== 'admin') asset.ownerId = auth.userId;
  else if (!isAdmin(auth)) throw new HttpError(403, 'Akses admin diperlukan.');
  if (query.assetId) where.assetId = query.assetId;
  if (view === 'catalog') {
    const full = await fullyOccupiedAssetIds(prisma, new Date());
    if (full.length) where.AND.push({ assetId: { notIn: full } });
  }
  if (query.categoryId) asset.categoryId = query.categoryId;
  if (query.q) asset.name = { contains: query.q, mode: 'insensitive' };
  where.asset = { is: asset };
  const page = query.page || 1,
    limit = query.limit || 20;
  const [total, units] = await prisma.$transaction([
    prisma.trackingUnit.count({ where }),
    prisma.trackingUnit.findMany({
      where,
      include: unitInclude,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { id: 'asc' }
    })
  ]);
  const now = new Date();
  return {
    items: units.map((unit) => serialize(unit, now, view === 'catalog')),
    meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    pollAfterSeconds: 5,
    source: 'SIMULATED',
    isLiveGps: false
  };
}

async function create(auth, user, payload) {
  await assertSellerEligible(user);
  const unit = await transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM assets WHERE id = ${payload.assetId}::uuid AND owner_id = ${auth.userId}::uuid FOR UPDATE`;
    const asset = await tx.asset.findUnique({
      where: { id: payload.assetId },
      include: { category: { select: { trackingEnabled: true } } }
    });
    if (!asset || asset.ownerId !== auth.userId || asset.status === 'ARCHIVED')
      throw new HttpError(404, 'Listing tidak tersedia.');
    if (asset.locationMode !== LOCATION_MODES.MOVING)
      throw new HttpError(409, 'Pilih mode Aset bergerak pada listing sebelum menambahkan pelacakan.');
    if (!asset.category?.trackingEnabled)
      throw new HttpError(
        409,
        'Kategori listing ini belum mendukung pelacakan. Minta Admin mengaktifkannya di konfigurasi kategori.'
      );
    let total = asset.totalQuantity;
    const stockWhere = asset.inventoryPoolId ? { inventoryPoolId: asset.inventoryPoolId } : { id: asset.id };
    if (asset.inventoryPoolId) {
      const [pool] =
        await tx.$queryRaw`SELECT total_quantity AS "totalQuantity" FROM inventory_pools WHERE id = ${asset.inventoryPoolId}::uuid FOR UPDATE`;
      total = pool.totalQuantity;
    }
    const count = await tx.trackingUnit.count({ where: { retiredAt: null, asset: { is: stockWhere } } });
    if (count >= total) throw new HttpError(409, 'Jumlah unit pelacakan sudah mencapai stok fisik listing.');
    const created = await tx.trackingUnit.create({
      data: { ...payload, source: 'SIMULATED', startedAt: new Date() },
      include: unitInclude
    });
    await log(tx, auth, created, 'TRACKING_SIMULATION_CREATED');
    return created;
  });
  return serialize(unit, new Date());
}

async function ownedUnit(tx, id, auth) {
  const initial = await tx.trackingUnit.findUnique({ where: { id }, include: unitInclude });
  assertOwner(initial, auth);
  await tx.$queryRaw`SELECT id FROM assets WHERE id = ${initial.assetId}::uuid FOR UPDATE`;
  if (initial.asset.inventoryPoolId)
    await tx.$queryRaw`SELECT id FROM inventory_pools WHERE id = ${initial.asset.inventoryPoolId}::uuid FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM tracking_units WHERE id = ${id}::uuid FOR UPDATE`;
  const current = await tx.trackingUnit.findUnique({ where: { id }, include: unitInclude });
  assertOwner(current, auth);
  return current;
}
async function currentTarget(tx, target) {
  if (!target) return null;
  return tx[relation(target.targetType)].findUnique({
    where: { id: target.targetId },
    include: { asset: true, availability: true }
  });
}
function inUse(order, now) {
  return order?.status === 'CONFIRMED' && order.bookingStartAt <= now && order.bookingEndAt > now;
}

// A paid order that has not ended and just lost its last unit would otherwise show "not
// configured" without the Buyer knowing why.
async function notifyIfUncovered(tx, target, now) {
  if (!target) return;
  const order = await currentTarget(tx, target);
  if (!order || order.status !== 'CONFIRMED' || order.bookingEndAt <= now) return;
  const remaining = await tx.trackingUnit.count({
    where: { retiredAt: null, ...assignedWhere(target) }
  });
  if (remaining > 0) return;
  await notificationService.createForUser(tx, {
    userId: order.buyerId,
    type: NOTIFICATION_TYPES.TRACKING_UNIT_CHANGED,
    title: 'Unit pelacakan dilepas',
    message:
      'Seller melepas unit pelacakan untuk pesanan Anda. Posisi unit belum tampil sampai Seller menugaskan unit lain.',
    referenceType: target.targetType,
    referenceId: target.targetId
  });
}

async function update(id, auth, payload) {
  const result = await transaction(async (tx) => {
    const unit = await ownedUnit(tx, id, auth);
    const now = new Date(),
      data = {};
    if (payload.paused === true && !unit.pausedAt) data.pausedAt = now;
    if (payload.paused === false && unit.pausedAt) {
      data.startedAt = new Date(+unit.startedAt + (+now - +unit.pausedAt));
      data.pausedAt = null;
    }
    if (payload.catalogVisible !== undefined) data.catalogVisible = payload.catalogVisible;
    // A corrected route starts again from its first point, also while the unit is in use; a
    // paused unit stays paused at that point.
    if (payload.routeCoordinates !== undefined || payload.durationSeconds !== undefined) {
      if (payload.routeCoordinates !== undefined) data.routeCoordinates = payload.routeCoordinates;
      if (payload.durationSeconds !== undefined) data.durationSeconds = payload.durationSeconds;
      data.startedAt = now;
      const willRemainPaused = payload.paused !== undefined ? payload.paused : Boolean(unit.pausedAt);
      if (willRemainPaused) data.pausedAt = now;
    }
    const changed = await tx.trackingUnit.update({ where: { id }, data, include: unitInclude });
    await log(tx, auth, changed, 'TRACKING_SIMULATION_UPDATED');
    return changed;
  });
  return serialize(result, new Date());
}

async function retire(id, auth) {
  return transaction(async (tx) => {
    const unit = await ownedUnit(tx, id, auth);
    const members = await tx.asset.findMany({
      where: unit.asset.inventoryPoolId
        ? { inventoryPoolId: unit.asset.inventoryPoolId, ownerId: auth.userId }
        : { id: unit.assetId },
      select: { id: true }
    });
    const promises = {
      assetId: { in: members.map((asset) => asset.id) },
      status: { in: ['PENDING_PAYMENT', 'CONFIRMED'] },
      bookingEndAt: { gt: new Date() },
      OR: [
        { specificationSnapshot: { path: ['listing', 'trackingMode'], equals: 'SIMULATED' } },
        { specificationSnapshot: { path: ['offer', 'trackingMode'], equals: 'SIMULATED' } }
      ]
    };
    if ((await tx.rentalOrder.count({ where: promises })) || (await tx.order.count({ where: promises })))
      throw new HttpError(
        409,
        'Masih ada pesanan yang menjanjikan pelacakan. Selesaikan pesanan sebelum memensiunkan unit.'
      );
    if (assignmentsOf(unit).some(({ order }) => inUse(order, new Date())))
      throw new HttpError(409, 'Unit sedang digunakan oleh pesanan aktif.');
    const changed = await tx.trackingUnit.update({
      where: { id },
      data: { retiredAt: new Date(), catalogVisible: false },
      include: unitInclude
    });
    await log(tx, auth, changed, 'TRACKING_SIMULATION_RETIRED');
    for (const target of scheduledTargets(unit)) await notifyIfUncovered(tx, target, new Date());
    return { id, retired: true };
  });
}

async function assign(id, auth, payload) {
  return transaction(async (tx) => {
    const initial = await tx.trackingUnit.findUnique({ where: { id }, include: unitInclude });
    assertOwner(initial, auth);
    // Lock asset/pool before destination order and tracking unit (canonical order shared with change requests).
    await tx.$queryRaw`SELECT id FROM assets WHERE id = ${initial.assetId}::uuid FOR UPDATE`;
    if (initial.asset.inventoryPoolId) {
      await tx.$queryRaw`SELECT id FROM inventory_pools WHERE id = ${initial.asset.inventoryPoolId}::uuid FOR UPDATE`;
    }
    if (payload.targetId) {
      if (payload.targetType === 'AUCTION_ORDER') {
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${payload.targetId}::uuid AND vendor_id = ${auth.userId}::uuid FOR UPDATE`;
      } else {
        await tx.$queryRaw`SELECT id FROM rental_orders WHERE id = ${payload.targetId}::uuid AND vendor_id = ${auth.userId}::uuid FOR UPDATE`;
      }
    }
    await tx.$queryRaw`SELECT id FROM tracking_units WHERE id = ${id}::uuid FOR UPDATE`;
    const unit = await tx.trackingUnit.findUnique({ where: { id }, include: unitInclude });
    assertOwner(unit, auth);
    const now = new Date();
    if (payload.targetId) {
      const order = await currentTarget(tx, payload);
      if (!order || order.vendorId !== auth.userId) throw new HttpError(404, 'Pesanan tidak ditemukan.');
      if (order.status !== 'CONFIRMED' || order.bookingEndAt <= now)
        throw new HttpError(409, 'Pelacakan membutuhkan pesanan berbayar yang belum berakhir.');
      if (orderTrackingMode(order) === 'NONE')
        throw new HttpError(409, 'Pesanan ini dibuat tanpa layanan pelacakan.');
      const matches =
        order.assetId === unit.assetId ||
        (unit.asset.inventoryPoolId && unit.asset.inventoryPoolId === order.asset?.inventoryPoolId);
      if (!matches)
        throw new HttpError(409, 'Unit tidak berasal dari aset pesanan atau stok fisik bersama yang sama.');
      if (
        assignmentsOf(unit).some(
          (assignment) =>
            assignment.targetType === payload.targetType && assignment.targetId === payload.targetId
        )
      )
        return serialize(unit, now);
      if (busyElsewhere(unit, payload, order, now))
        throw new HttpError(409, 'Unit bertabrakan dengan jadwal pesanan lain atau waktu persiapannya.');
      const count = await tx.trackingUnit.count({
        where: { retiredAt: null, ...assignedWhere(payload) }
      });
      if (count >= order.quantity)
        throw new HttpError(409, 'Jumlah unit sudah memenuhi jumlah dalam pesanan.');
      await persistAssignments(tx, [unit], payload);
    } else {
      const scheduled = assignmentsOf(unit).filter(
        ({ order }) => order.status === 'CONFIRMED' && order.bookingEndAt > now
      );
      if (scheduled.some(({ order }) => orderTrackingMode(order) === 'SIMULATED' || inUse(order, now)))
        throw new HttpError(
          409,
          'Unit masih diperlukan oleh pesanan berbayar. Ubah penugasan pesanan sebelum jadwal dimulai, bukan melepas seluruh antrean.'
        );
      if (scheduled.length > 1)
        throw new HttpError(
          409,
          'Unit memiliki beberapa penugasan. Ubah penugasan untuk pesanan yang sesuai, bukan melepas seluruh antrean.'
        );
      for (const previous of scheduled) {
        await tx.trackingAssignment.deleteMany({
          where: { unitId: id, [field(previous.targetType)]: previous.targetId }
        });
        await tx.trackingUnit.updateMany({
          where: { id, [field(previous.targetType)]: previous.targetId },
          data: { orderId: null, rentalOrderId: null }
        });
        await notifyIfUncovered(tx, previous, now);
      }
    }
    const changed = await tx.trackingUnit.findUnique({ where: { id }, include: unitInclude });
    await log(tx, auth, changed, 'TRACKING_UNIT_ASSIGNED');
    return serialize(changed, now);
  });
}

async function forOrder(auth, target, query = {}) {
  return transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const order = await currentTarget(tx, target);
      if (!order || !(isAdmin(auth) || order.buyerId === auth.userId || order.vendorId === auth.userId))
        throw new HttpError(404, 'Pesanan tidak ditemukan.');
      const now = new Date();
      const state =
        orderTrackingMode(order) === 'NONE'
          ? 'NOT_OFFERED'
          : order.status === 'PENDING_PAYMENT'
            ? 'AWAITING_PAYMENT'
            : order.status === 'CANCELLED'
              ? 'CANCELLED'
              : order.status !== 'CONFIRMED' || order.bookingEndAt <= now
                ? 'ENDED'
                : order.bookingStartAt > now
                  ? 'SCHEDULED'
                  : 'ACTIVE';
      const page = query.page || 1,
        limit = query.limit || 20;
      const where = {
        retiredAt: null,
        ...assignedWhere(target),
        asset: { is: { ownerId: order.vendorId } }
      };
      const total = state === 'ACTIVE' ? await tx.trackingUnit.count({ where }) : 0;
      const units = total
        ? await tx.trackingUnit.findMany({
            where,
            include: unitInclude,
            orderBy: { id: 'asc' },
            skip: (page - 1) * limit,
            take: limit
          })
        : [];
      return {
        state: state === 'ACTIVE' && !total ? 'NOT_CONFIGURED' : state,
        requiredQuantity: order.quantity ?? 1,
        source: 'SIMULATED',
        isLiveGps: false,
        pollAfterSeconds: 5,
        meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
        items: units.map((unit) => ({
          id: unit.id,
          assetId: unit.assetId,
          label: unit.label,
          ...(unit.asset
            ? {
                asset: {
                  id: unit.asset.id,
                  name: unit.asset.name,
                  category: unit.asset.category
                }
              }
            : {}),
          ...simulatedPosition(unit, now)
        }))
      };
    },
    { isolationLevel: 'RepeatableRead', timeout: 15000 }
  );
}

module.exports = { list, create, update, retire, assign, forOrder };
