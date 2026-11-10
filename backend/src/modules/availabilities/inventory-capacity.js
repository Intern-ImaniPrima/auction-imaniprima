const HttpError = require('../../utils/http-error');
const { quantityOf } = require('../../utils/rental-quantity');
const { inventoryWhere, inventoryMembers, eventsByAsset } = require('../inventory-pools/inventory-members');
const { bookingOccupancy, bufferPolicy, hasBuffer, occupancyEvents } = require('./booking-buffer');
const { normalizePeriods, periodRuns } = require('../../utils/quantity-periods');

function reservationEvents(reservations, startAt, endAt) {
  const events = new Map([
    [+startAt, 0],
    [+endAt, 0]
  ]);
  for (const reservation of reservations) {
    const start = Math.max(+startAt, +reservation.startAt);
    const end = Math.min(+endAt, +reservation.endAt);
    if (start >= end) continue;
    const quantity = quantityOf(reservation.quantity);
    events.set(start, (events.get(start) || 0) + quantity);
    events.set(end, (events.get(end) || 0) - quantity);
  }
  return [...events].sort(([a], [b]) => a - b);
}

function peakReservedQuantity(reservations, startAt, endAt) {
  let used = 0;
  let peak = 0;
  for (const [, delta] of reservationEvents(reservations, startAt, endAt)) {
    used += delta;
    peak = Math.max(peak, used);
  }
  return peak;
}

async function assertInventoryCapacity(client, asset, startAt, endAt, quantity, quantityPeriods = null) {
  quantity = quantityOf(quantity);
  const physical = bookingOccupancy(asset, startAt, endAt);
  const slots = await client.assetAvailability.findMany({
    where: {
      ...inventoryWhere(asset),
      OR: [
        {
          status: 'RESERVED',
          occupiedStartAt: { lt: physical.occupiedEndAt },
          occupiedEndAt: { gt: physical.occupiedStartAt }
        },
        {
          status: 'BLOCKED',
          startAt: { lt: physical.occupiedEndAt },
          endAt: { gt: physical.occupiedStartAt }
        }
      ]
    }
  });
  const maintenance = await client.inventoryMaintenance.findMany({
    where: {
      ...inventoryWhere(asset),
      status: 'ACTIVE',
      startAt: { lt: physical.occupiedEndAt },
      endAt: { gt: physical.occupiedStartAt }
    }
  });
  const occupied = [...occupancyEvents(slots.filter((slot) => slot.status === 'RESERVED')), ...maintenance];
  const remaining =
    quantityOf(asset.totalQuantity) -
    peakReservedQuantity(occupied, physical.occupiedStartAt, physical.occupiedEndAt);
  const periods = normalizePeriods(quantityPeriods, startAt, endAt, quantity);
  const exceedsCapacity = periods
    ? peakReservedQuantity(
        [...occupied, ...periodRuns(periods, physical.bufferBeforeMinutes, physical.bufferAfterMinutes)],
        physical.occupiedStartAt,
        physical.occupiedEndAt
      ) > quantityOf(asset.totalQuantity)
    : quantity > remaining;
  if (slots.some((slot) => slot.status === 'BLOCKED') || exceedsCapacity) {
    throw new HttpError(409, 'Jumlah unit yang tersedia tidak mencukupi sepanjang jadwal yang dipilih.');
  }
  return remaining;
}

async function assertAllocationCapacity(client, plans) {
  const groups = new Map();
  for (const plan of plans) {
    const asset = plan.bid.asset;
    const physical = bookingOccupancy(asset, plan.startAt, plan.endAt);
    const key = asset.inventoryPoolId || asset.id;
    if (!groups.has(key))
      groups.set(key, {
        asset,
        candidates: [],
        startAt: physical.occupiedStartAt,
        endAt: physical.occupiedEndAt
      });
    const group = groups.get(key);
    group.startAt = new Date(Math.min(+group.startAt, +physical.occupiedStartAt));
    group.endAt = new Date(Math.max(+group.endAt, +physical.occupiedEndAt));
    group.candidates.push(
      ...(plan.quantityPeriods
        ? periodRuns(plan.quantityPeriods, physical.bufferBeforeMinutes, physical.bufferAfterMinutes)
        : [{ startAt: physical.occupiedStartAt, endAt: physical.occupiedEndAt, quantity: plan.quantity }])
    );
  }
  for (const { asset, startAt, endAt, candidates } of groups.values()) {
    const slots = await client.assetAvailability.findMany({
      where: {
        ...inventoryWhere(asset),
        OR: [
          { status: 'RESERVED', occupiedStartAt: { lt: endAt }, occupiedEndAt: { gt: startAt } },
          { status: 'BLOCKED', startAt: { lt: endAt }, endAt: { gt: startAt } }
        ]
      }
    });
    const maintenance = await client.inventoryMaintenance.findMany({
      where: {
        ...inventoryWhere(asset),
        status: 'ACTIVE',
        startAt: { lt: endAt },
        endAt: { gt: startAt }
      }
    });
    if (
      slots.some((slot) => slot.status === 'BLOCKED') ||
      peakReservedQuantity(
        [
          ...occupancyEvents(slots.filter((slot) => slot.status === 'RESERVED')),
          ...maintenance,
          ...candidates
        ],
        startAt,
        endAt
      ) > quantityOf(asset.totalQuantity)
    ) {
      throw new HttpError(
        409,
        'Gabungan penawaran memakai stok fisik yang sama atau kapasitasnya tidak lagi cukup. Ubah pilihan dan muat ulang.'
      );
    }
  }
}

async function reservePooledRange(
  tx,
  asset,
  source,
  startAt,
  endAt,
  currency,
  quantity,
  quantityPeriods = null
) {
  const locked = await tx.$queryRaw`
    SELECT id, total_quantity AS "totalQuantity", inventory_pool_id AS "inventoryPoolId",
      buffer_before_minutes AS "bufferBeforeMinutes", buffer_after_minutes AS "bufferAfterMinutes" FROM assets
    WHERE id = CAST(${asset.id} AS uuid) FOR UPDATE
  `;
  if (locked.length !== 1) throw new HttpError(409, 'Aset tidak lagi tersedia.');
  await assertInventoryCapacity(
    tx,
    {
      ...asset,
      totalQuantity: locked[0].totalQuantity,
      inventoryPoolId: locked[0].inventoryPoolId || asset.inventoryPoolId,
      bufferBeforeMinutes: locked[0].bufferBeforeMinutes ?? asset.bufferBeforeMinutes,
      bufferAfterMinutes: locked[0].bufferAfterMinutes ?? asset.bufferAfterMinutes
    },
    startAt,
    endAt,
    quantity,
    quantityPeriods
  );
  return tx.assetAvailability.create({
    data: {
      assetId: asset.id,
      startAt,
      endAt,
      status: 'RESERVED',
      quantity: quantityOf(quantity),
      pooledReservation: true,
      ...(quantityPeriods ? { quantityPeriods } : {}),
      currency,
      priceAmount:
        source?.priceAmount ??
        asset.defaultPriceAmount ??
        asset.metadata?.rentalPricing?.unitPriceAmount ??
        null,
      ...(source?.operatingHours ? { operatingHours: source.operatingHours } : {})
    }
  });
}

async function assertStockReduction(tx, asset, totalQuantity) {
  totalQuantity = quantityOf(totalQuantity);
  if (asset.inventoryPoolId && totalQuantity !== quantityOf(asset.totalQuantity)) {
    throw new HttpError(409, 'Ubah jumlah melalui sumber stok bersama agar semua listing tetap konsisten.');
  }
  await tx.$queryRaw`SELECT id FROM assets WHERE id = CAST(${asset.id} AS uuid) FOR UPDATE`;
  const now = new Date();
  const reservations = await tx.assetAvailability.findMany({
    where: { assetId: asset.id, status: 'RESERVED', occupiedEndAt: { gt: now } }
  });
  const maintenance = await tx.inventoryMaintenance.findMany({
    where: { assetId: asset.id, status: 'ACTIVE', endAt: { gt: now } }
  });
  if (
    peakReservedQuantity([...occupancyEvents(reservations), ...maintenance], now, new Date('9999-01-01')) >
      totalQuantity ||
    (totalQuantity === 1 && reservations.some((slot) => slot.pooledReservation))
  ) {
    throw new HttpError(409, 'Stok tidak dapat dikurangi karena masih terikat reservasi aktif.');
  }
  // Tracking markers stand for physical units, so there can never be more of them than stock.
  const markers = await tx.trackingUnit.count({ where: { assetId: asset.id, retiredAt: null } });
  if (markers > totalQuantity) {
    throw new HttpError(
      409,
      `Stok tidak dapat dikurangi di bawah ${markers} unit pelacakan aktif. Pensiunkan unit pelacakan lebih dulu.`
    );
  }
}

async function assertCalendarEditable(tx, availability) {
  await tx.$queryRaw`SELECT id FROM assets WHERE id = CAST(${availability.assetId} AS uuid) FOR UPDATE`;
  const reservation = await tx.assetAvailability.findFirst({
    where: {
      assetId: availability.assetId,
      status: 'RESERVED',
      pooledReservation: true,
      startAt: { lt: availability.endAt },
      endAt: { gt: availability.startAt }
    }
  });
  if (reservation) {
    throw new HttpError(
      409,
      'Jadwal masih memiliki reservasi unit aktif dan tidak dapat diubah atau dihapus.'
    );
  }
}

function capacitySegments(source, reservations, totalQuantity, maintenance = [], blocked = []) {
  const reservationDeltas = new Map(reservationEvents(reservations, source.startAt, source.endAt));
  const maintenanceDeltas = new Map(reservationEvents(maintenance, source.startAt, source.endAt));
  const blockedDeltas = new Map(
    reservationEvents(
      blocked.map((row) => ({ ...row, quantity: 1 })),
      source.startAt,
      source.endAt
    )
  );
  const times = [
    ...new Set([...reservationDeltas.keys(), ...maintenanceDeltas.keys(), ...blockedDeltas.keys()])
  ].sort((a, b) => a - b);
  let reservedQuantity = 0;
  let maintenanceQuantity = 0;
  let blockedCount = 0;
  return times.slice(0, -1).map((start, index) => {
    reservedQuantity += reservationDeltas.get(start) || 0;
    maintenanceQuantity += maintenanceDeltas.get(start) || 0;
    blockedCount += blockedDeltas.get(start) || 0;
    const end = times[index + 1];
    return {
      startAt: new Date(start),
      endAt: new Date(end),
      reservedQuantity,
      availableQuantity: blockedCount
        ? 0
        : Math.max(0, totalQuantity - reservedQuantity - maintenanceQuantity),
      ...(maintenance.length ? { maintenanceQuantity } : {}),
      ...(blocked.length ? { blockedQuantity: blockedCount ? totalQuantity : 0 } : {})
    };
  });
}

async function inventoryCalendar(client, asset, slots) {
  const [enriched] = await inventoryCalendars(client, [{ ...asset, availabilities: slots }]);
  return enriched.availabilities;
}

async function inventoryCalendars(client, assets) {
  if (!assets.length) return assets;
  const now = new Date();
  const targets = await inventoryMembers(client, assets);
  const maintenance = await client.inventoryMaintenance.findMany({
    where: { assetId: { in: [...targets.keys()] }, status: 'ACTIVE', endAt: { gt: now } },
    select: { assetId: true, startAt: true, endAt: true, quantity: true }
  });
  const maintenanceByAsset = eventsByAsset(maintenance, targets);
  const reservations = await client.assetAvailability.findMany({
    where: {
      assetId: { in: [...targets.keys()] },
      OR: [
        { status: 'RESERVED', occupiedEndAt: { gt: now } },
        { status: 'BLOCKED', endAt: { gt: now } }
      ]
    }
  });
  const byAsset = eventsByAsset(
    occupancyEvents(reservations.filter((row) => row.status === 'RESERVED')),
    targets
  );
  const blockedByAsset = eventsByAsset(
    reservations.filter((row) => row.status === 'BLOCKED'),
    targets
  );
  return assets.map((asset) => {
    const totalQuantity = quantityOf(asset.totalQuantity);
    const reductions = maintenanceByAsset.get(asset.id) || [];
    const commitments = byAsset.get(asset.id) || [];
    if (
      totalQuantity === 1 &&
      !reductions.length &&
      !asset.inventoryPoolId &&
      !hasBuffer(asset) &&
      !commitments.some((row) => row.pooledReservation || hasBuffer(row))
    )
      return asset;
    const blocks = blockedByAsset.get(asset.id) || [];
    return {
      ...asset,
      availabilities: asset.availabilities.map((slot) => ({
        ...slot,
        totalQuantity,
        ...(slot.status === 'AVAILABLE'
          ? {
              capacitySegments: capacitySegments(slot, commitments, totalQuantity, reductions, blocks),
              ...(hasBuffer(asset)
                ? {
                    ...bufferPolicy(asset),
                    inventorySegments: capacitySegments(
                      {
                        startAt: bookingOccupancy(asset, slot.startAt, slot.endAt, false).occupiedStartAt,
                        endAt: bookingOccupancy(asset, slot.startAt, slot.endAt, false).occupiedEndAt
                      },
                      commitments,
                      totalQuantity,
                      reductions,
                      blocks
                    )
                  }
                : {})
            }
          : {})
      }))
    };
  });
}

module.exports = {
  assertAllocationCapacity,
  peakReservedQuantity,
  assertInventoryCapacity,
  reservePooledRange,
  assertStockReduction,
  assertCalendarEditable,
  capacitySegments,
  inventoryCalendar,
  inventoryCalendars
};
