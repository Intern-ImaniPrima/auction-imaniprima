const HttpError = require('../../utils/http-error');
const { quantityOf } = require('../../utils/rental-quantity');
const { peakReservedQuantity } = require('../availabilities/inventory-capacity');
const { assertOperatingRange } = require('../availabilities/operating-hours');
const { calculateRentalPricing } = require('./rental-pricing.service');
const { inventoryMembers, eventsByAsset } = require('../inventory-pools/inventory-members');
const { bookingOccupancy, occupancyEvents } = require('../availabilities/booking-buffer');

const BATCH_SIZE = 100;

function bookableWindows(asset, commitments, query) {
  const startAt = query.bookingStartAt;
  const endAt = query.bookingEndAt;
  const quantity = quantityOf(query.quantity);
  if (startAt <= new Date()) return [];
  let physical;
  try {
    physical = bookingOccupancy(asset, startAt, endAt);
  } catch (error) {
    if (error instanceof HttpError && error.statusCode === 409) return [];
    throw error;
  }
  const overlaps = commitments.filter(
    (row) => row.startAt < physical.occupiedEndAt && row.endAt > physical.occupiedStartAt
  );
  if (overlaps.some((row) => row.status === 'BLOCKED')) return [];
  const remaining =
    quantityOf(asset.totalQuantity) -
    peakReservedQuantity(overlaps, physical.occupiedStartAt, physical.occupiedEndAt);
  if (remaining < quantity) return [];
  return asset.availabilities.filter((window) => {
    try {
      assertOperatingRange(window.operatingHours, startAt, endAt);
      calculateRentalPricing({ ...window, asset }, { startAt, endAt, quantity });
      return true;
    } catch (error) {
      if (error instanceof HttpError && error.statusCode === 409) return false;
      throw error;
    }
  });
}

// Evaluate every candidate before pagination, including alternatives for category facets.
async function matchingInventory(client, assetWhere, slotWhere, query) {
  const assetIds = [];
  const slotIds = [];
  let cursor;
  for (;;) {
    const assets = await client.asset.findMany({
      where: {
        ...assetWhere,
        ...(cursor ? { id: { gt: cursor } } : {}),
        totalQuantity: { gte: quantityOf(query.quantity) },
        availabilities: { some: slotWhere }
      },
      orderBy: { id: 'asc' },
      take: BATCH_SIZE,
      select: {
        id: true,
        totalQuantity: true,
        inventoryPoolId: true,
        bufferBeforeMinutes: true,
        bufferAfterMinutes: true,
        category: { select: { durationUnit: true } },
        availabilities: { where: slotWhere }
      }
    });
    if (!assets.length) break;
    const targets = await inventoryMembers(client, assets);
    const physicalStart = new Date(
      +query.bookingStartAt - Math.max(0, ...assets.map((asset) => asset.bufferBeforeMinutes || 0)) * 60000
    );
    const physicalEnd = new Date(
      +query.bookingEndAt + Math.max(0, ...assets.map((asset) => asset.bufferAfterMinutes || 0)) * 60000
    );
    const commitments = await client.assetAvailability.findMany({
      where: {
        assetId: { in: [...targets.keys()] },
        OR: [
          { status: 'RESERVED', occupiedStartAt: { lt: physicalEnd }, occupiedEndAt: { gt: physicalStart } },
          { status: 'BLOCKED', startAt: { lt: physicalEnd }, endAt: { gt: physicalStart } }
        ]
      },
      select: {
        assetId: true,
        status: true,
        startAt: true,
        endAt: true,
        occupiedStartAt: true,
        occupiedEndAt: true,
        quantityPeriods: true,
        bufferBeforeMinutes: true,
        bufferAfterMinutes: true,
        quantity: true
      }
    });
    const maintenance = await client.inventoryMaintenance.findMany({
      where: {
        assetId: { in: [...targets.keys()] },
        status: 'ACTIVE',
        startAt: { lt: physicalEnd },
        endAt: { gt: physicalStart }
      },
      select: { assetId: true, startAt: true, endAt: true, quantity: true }
    });
    const byAsset = eventsByAsset([...occupancyEvents(commitments), ...maintenance], targets);
    for (const asset of assets) {
      const windows = bookableWindows(asset, byAsset.get(asset.id) || [], query);
      if (windows.length) {
        assetIds.push(asset.id);
        slotIds.push(...windows.map((window) => window.id));
      }
    }
    cursor = assets[assets.length - 1].id;
    if (assets.length < BATCH_SIZE) break;
  }
  return { assetIds, slotIds };
}

module.exports = { bookableWindows, matchingInventory };
