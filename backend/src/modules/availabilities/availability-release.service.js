const HttpError = require('../../utils/http-error');
const { restoreSupplyData } = require('./availability-supply-snapshot');

function sameSupply(left, right) {
  return (
    String(left.priceAmount) === String(right.priceAmount) &&
    left.currency === right.currency &&
    (left.notes || '') === (right.notes || '') &&
    JSON.stringify(left.operatingHours || null) === JSON.stringify(right.operatingHours || null)
  );
}

async function releaseAvailability(tx, id, { movingRentalOrderId, movingOrderId } = {}) {
  await tx.$queryRaw`
    SELECT a."id" FROM "assets" a JOIN "asset_availabilities" v ON v."asset_id" = a."id"
    WHERE v."id" = CAST(${id} AS uuid) FOR UPDATE OF a
  `;
  const current = await tx.assetAvailability.findUnique({ where: { id } });
  if (current?.pooledReservation) {
    return tx.assetAvailability.updateMany({
      where: { id, status: 'RESERVED', pooledReservation: true },
      data: { status: 'CANCELLED' }
    });
  }
  if (current?.supplySnapshot != null) {
    const supply = restoreSupplyData(current.supplySnapshot, current);
    const released = await tx.assetAvailability.updateMany({
      where: { id, status: 'RESERVED' },
      data: { status: 'CANCELLED' }
    });
    if (released.count === 1) {
      for (const data of supply) {
        const restored = await tx.assetAvailability.create({ data });
        await coalesceSupply(tx, restored, { movingRentalOrderId, movingOrderId });
      }
    }
    return released;
  }
  const released = await tx.assetAvailability.updateMany({
    where: { id, status: 'RESERVED' },
    data: { status: 'AVAILABLE' }
  });
  if (released.count !== 1) return released;
  const anchor = await tx.assetAvailability.findUnique({ where: { id } });
  await coalesceSupply(tx, anchor, { movingRentalOrderId, movingOrderId });
  return released;
}

async function coalesceSupply(tx, anchor, { movingRentalOrderId, movingOrderId }) {
  const id = anchor.id;
  const windows = await tx.assetAvailability.findMany({
    where: {
      assetId: anchor.assetId,
      status: 'AVAILABLE',
      rentalOrders: {
        none: {
          status: { not: 'CANCELLED' },
          // Only the locked rental being moved may relinquish its own anchor. Other live
          // references still prevent coalescing, including those on neighboring windows.
          ...(movingRentalOrderId ? { id: { not: movingRentalOrderId } } : {})
        }
      },
      orders: {
        none: {
          status: { not: 'CANCELLED' },
          ...(movingOrderId ? { id: { not: movingOrderId } } : {})
        }
      }
    },
    orderBy: { startAt: 'asc' }
  });
  if (!windows.some((item) => item.id === id)) return;
  let startAt = anchor.startAt;
  let endAt = anchor.endAt;
  const neighbors = [];
  const used = new Set([id]);
  // Only contiguous, identical free supply is restored. Keep every historical row/reference.
  for (;;) {
    const next = windows.find(
      (item) =>
        !used.has(item.id) &&
        sameSupply(anchor, item) &&
        (+item.endAt === +startAt || +item.startAt === +endAt)
    );
    if (!next) break;
    used.add(next.id);
    neighbors.push(next);
    if (+next.endAt === +startAt) startAt = next.startAt;
    else endAt = next.endAt;
  }
  if (!neighbors.length) return;
  for (const window of neighbors) {
    const retired = await tx.assetAvailability.updateMany({
      where: { id: window.id, status: 'AVAILABLE', updatedAt: window.updatedAt },
      data: { status: 'CANCELLED' }
    });
    if (retired.count !== 1) throw new HttpError(409, 'Jadwal berubah saat dipulihkan. Coba kembali.');
  }
  const expanded = await tx.assetAvailability.updateMany({
    where: { id, status: 'AVAILABLE', updatedAt: anchor.updatedAt },
    data: { startAt, endAt }
  });
  if (expanded.count !== 1) throw new HttpError(409, 'Jadwal berubah saat dipulihkan. Coba kembali.');
}

module.exports = { releaseAvailability, sameSupply };
