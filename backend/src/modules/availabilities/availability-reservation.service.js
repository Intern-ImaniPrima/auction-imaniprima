const { ASSET_STATUSES, AVAILABILITY_STATUSES } = require('../../constants/assets');
const HttpError = require('../../utils/http-error');
const { isRetryableTransactionError } = require('../../utils/transaction-lock');
const { assertOperatingRange } = require('./operating-hours');
const { reservePooledRange } = require('./inventory-capacity');
const { quantityOf, rethrowCapacityError } = require('../../utils/rental-quantity');
const { hasBuffer } = require('./booking-buffer');
const { captureSupply } = require('./availability-supply-snapshot');

const AVAILABILITY_OVERLAP_CONSTRAINT = 'asset_availabilities_no_active_schedule_overlap';

function isSameInstant(left, right) {
  return left.getTime() === right.getTime();
}

function rethrowReservationError(error, conflictMessage) {
  if (error instanceof HttpError) {
    throw error;
  }

  if (error?.message?.includes(AVAILABILITY_OVERLAP_CONSTRAINT) || isRetryableTransactionError(error)) {
    throw new HttpError(409, conflictMessage);
  }

  return rethrowCapacityError(error);
}

function assertRangeInsideAvailability(availability, startAt, endAt) {
  if (startAt >= endAt) {
    throw new HttpError(400, 'Booking end time must be after its start time');
  }

  if (startAt < availability.startAt || endAt > availability.endAt) {
    throw new HttpError(409, 'Waktu yang dipilih berada di luar jadwal tersedia seller.');
  }
}

function buildRemainderData(availability, startAt, endAt) {
  return {
    assetId: availability.assetId,
    status: AVAILABILITY_STATUSES.AVAILABLE,
    startAt,
    endAt,
    priceAmount: availability.priceAmount,
    currency: availability.currency,
    notes: availability.notes || null,
    ...(availability.operatingHours ? { operatingHours: availability.operatingHours } : {})
  };
}

async function reserveAvailabilityRange(
  tx,
  availability,
  startAt,
  endAt,
  conflictMessage = 'Availability is no longer available',
  quantity = 1
) {
  assertRangeInsideAvailability(availability, startAt, endAt);
  assertOperatingRange(availability.operatingHours, startAt, endAt);
  quantity = quantityOf(quantity);
  if (
    quantityOf(availability.asset?.totalQuantity) > 1 ||
    availability.asset?.inventoryPoolId ||
    hasBuffer(availability.asset)
  ) {
    try {
      return await reservePooledRange(
        tx,
        availability.asset,
        availability,
        startAt,
        endAt,
        availability.currency,
        quantity
      );
    } catch (error) {
      return rethrowReservationError(error, conflictMessage);
    }
  }
  if (quantity !== 1) throw new HttpError(409, 'Jumlah unit melebihi stok listing.');

  try {
    const isFullRange =
      isSameInstant(startAt, availability.startAt) && isSameInstant(endAt, availability.endAt);
    const reservationData = {
      status: AVAILABILITY_STATUSES.RESERVED
    };

    if (!isFullRange) {
      reservationData.startAt = startAt;
      reservationData.endAt = endAt;
    }

    const reserved = await tx.assetAvailability.updateMany({
      where: {
        id: availability.id,
        status: AVAILABILITY_STATUSES.AVAILABLE,
        updatedAt: availability.updatedAt
      },
      data: reservationData
    });

    if (reserved.count !== 1) {
      throw new HttpError(409, conflictMessage);
    }

    if (availability.startAt < startAt) {
      await tx.assetAvailability.create({
        data: buildRemainderData(availability, availability.startAt, startAt)
      });
    }

    if (endAt < availability.endAt) {
      await tx.assetAvailability.create({
        data: buildRemainderData(availability, endAt, availability.endAt)
      });
    }

    return {
      ...availability,
      status: AVAILABILITY_STATUSES.RESERVED,
      startAt,
      endAt,
      occupiedStartAt: startAt,
      occupiedEndAt: endAt
    };
  } catch (error) {
    return rethrowReservationError(error, conflictMessage);
  }
}

async function reserveReverseOfferRange(
  tx,
  asset,
  startAt,
  endAt,
  currency,
  quantity = 1,
  quantityPeriods = null
) {
  quantity = quantityOf(quantity);
  const conflictMessage =
    'Jadwal penawaran tidak lagi tersedia. Pilih penawaran lain atau minta Seller memperbarui jadwal.';
  const locked = await tx.$queryRaw`
    SELECT "id", "owner_id" AS "ownerId", "category_id" AS "categoryId", "status",
      "total_quantity" AS "totalQuantity", "inventory_pool_id" AS "inventoryPoolId",
      buffer_before_minutes AS "bufferBeforeMinutes", buffer_after_minutes AS "bufferAfterMinutes"
    FROM "assets" WHERE "id" = CAST(${asset.id} AS uuid) FOR UPDATE
  `;
  if (
    locked.length !== 1 ||
    locked[0].ownerId !== asset.ownerId ||
    locked[0].categoryId !== asset.categoryId ||
    ![ASSET_STATUSES.ACTIVE, ASSET_STATUSES.INVENTORY].includes(locked[0].status)
  ) {
    throw new HttpError(
      409,
      'Listing penawaran berubah atau tidak lagi aktif. Tinjau kembali sebelum memilih.'
    );
  }
  if (!Number.isFinite(+startAt) || !Number.isFinite(+endAt) || startAt <= new Date() || endAt <= startAt) {
    throw new HttpError(
      409,
      'Jadwal penawaran telah lewat atau tidak valid. Minta Seller memperbarui jadwal.'
    );
  }
  const totalQuantity = quantityOf(locked[0].totalQuantity ?? asset.totalQuantity);
  if (quantity > totalQuantity) throw new HttpError(409, 'Jumlah unit melebihi stok listing.');
  if (totalQuantity > 1 || locked[0].inventoryPoolId || hasBuffer(locked[0]) || quantityPeriods) {
    const calendar = await tx.assetAvailability.findMany({
      where: { assetId: asset.id, status: 'AVAILABLE', startAt: { lt: endAt }, endAt: { gt: startAt } }
    });
    for (const slot of calendar) assertOperatingRange(slot.operatingHours, startAt, endAt);
    const rules = new Set(calendar.map((slot) => JSON.stringify(slot.operatingHours || null)));
    const rates = new Set(calendar.map((slot) => String(slot.priceAmount)));
    if (rules.size > 1 || rates.size > 1 || calendar.some((slot) => slot.currency !== currency)) {
      throw new HttpError(
        409,
        'Seller perlu menyamakan tarif dan jam operasional pada rentang penawaran ini.'
      );
    }
    try {
      return await reservePooledRange(
        tx,
        {
          ...asset,
          ...locked[0],
          totalQuantity,
          inventoryPoolId: locked[0].inventoryPoolId || asset.inventoryPoolId
        },
        calendar[0],
        startAt,
        endAt,
        currency,
        quantity,
        quantityPeriods
      );
    } catch (error) {
      return rethrowReservationError(error, conflictMessage);
    }
  }
  const covering = await tx.assetAvailability.findFirst({
    where: {
      assetId: asset.id,
      status: AVAILABILITY_STATUSES.AVAILABLE,
      startAt: { lte: startAt },
      endAt: { gte: endAt }
    },
    orderBy: { startAt: 'desc' }
  });
  if (covering) return reserveAvailabilityRange(tx, covering, startAt, endAt, conflictMessage);

  // A bid commits supply without requiring a public calendar first. Preserve every
  // existing rule and outside remainder when consolidating partial open windows.
  try {
    const overlaps = await tx.assetAvailability.findMany({
      where: {
        assetId: asset.id,
        status: {
          in: [AVAILABILITY_STATUSES.AVAILABLE, AVAILABILITY_STATUSES.RESERVED, AVAILABILITY_STATUSES.BLOCKED]
        },
        startAt: { lt: endAt },
        endAt: { gt: startAt }
      }
    });
    for (const slot of overlaps) {
      if (slot.status !== AVAILABILITY_STATUSES.AVAILABLE) throw new HttpError(409, conflictMessage);
      assertOperatingRange(slot.operatingHours, startAt, endAt);
    }
    const rules = overlaps.filter((slot) => slot.operatingHours).map((slot) => slot.operatingHours);
    if (new Set(rules.map((rule) => JSON.stringify(rule))).size > 1) {
      throw new HttpError(409, 'Seller perlu menyamakan aturan jam operasional untuk rentang penawaran ini.');
    }
    const defaultRate = asset.defaultPriceAmount ?? asset.metadata?.rentalPricing?.unitPriceAmount ?? null;
    const rates = new Set(overlaps.map((slot) => String(slot.priceAmount ?? defaultRate)));
    if (rates.size > 1 || overlaps.some((slot) => slot.currency && slot.currency !== currency)) {
      throw new HttpError(409, 'Seller perlu menyamakan tarif kalender pada rentang penawaran ini.');
    }
    const supplySnapshot = captureSupply(overlaps, startAt, endAt);
    for (const slot of overlaps) {
      const retired = await tx.assetAvailability.updateMany({
        where: { id: slot.id, status: AVAILABILITY_STATUSES.AVAILABLE, updatedAt: slot.updatedAt },
        data: { status: AVAILABILITY_STATUSES.CANCELLED }
      });
      if (retired.count !== 1) throw new HttpError(409, conflictMessage);
      if (slot.startAt < startAt) {
        await tx.assetAvailability.create({ data: buildRemainderData(slot, slot.startAt, startAt) });
      }
      if (slot.endAt > endAt) {
        await tx.assetAvailability.create({ data: buildRemainderData(slot, endAt, slot.endAt) });
      }
    }
    return await tx.assetAvailability.create({
      data: {
        assetId: asset.id,
        status: AVAILABILITY_STATUSES.RESERVED,
        supplySnapshot,
        startAt,
        endAt,
        priceAmount: overlaps[0]?.priceAmount ?? defaultRate,
        currency,
        ...(rules[0] ? { operatingHours: rules[0] } : {})
      }
    });
  } catch (error) {
    return rethrowReservationError(error, conflictMessage);
  }
}

module.exports = { reserveAvailabilityRange, reserveReverseOfferRange };
