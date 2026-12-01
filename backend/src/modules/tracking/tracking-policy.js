const { z } = require('zod');
const HttpError = require('../../utils/http-error');

const trackingModeSchema = z.enum(['NONE', 'SIMULATED']);

function trackingMode(asset) {
  const mode = asset?.trackingMode ?? asset?.metadata?.tracking?.mode;
  return trackingModeSchema.safeParse(mode).success ? mode : null;
}

// An absent choice on legacy snapshots stays unknown; current listing edits are not a contract.
function orderTrackingMode(order) {
  const snapshot = order?.specificationSnapshot;
  const offer = snapshot?.offer;
  if (offer && Object.hasOwn(offer, 'trackingMode')) return offer.trackingMode;
  return trackingMode(snapshot?.listing);
}

function trackingMetadata(payload, metadata, current = null) {
  if (payload.trackingMode !== undefined && !trackingModeSchema.safeParse(payload.trackingMode).success)
    throw new HttpError(400, 'Pilih NONE atau SIMULATED untuk pelacakan.');
  const mode = payload.trackingMode ?? trackingMode(current);
  if (mode === null) return metadata;
  return { ...(metadata || {}), tracking: { mode } };
}

function assertTrackingMetadataInput(payload) {
  if (payload.metadata && Object.hasOwn(payload.metadata, 'tracking'))
    throw new HttpError(400, 'Gunakan field trackingMode, bukan metadata.tracking.');
}

async function assertTrackingChoice(tx, asset) {
  if (trackingMode(asset) !== 'SIMULATED') return;
  const category =
    asset.category ??
    (asset.categoryId ? await tx.category.findUnique({ where: { id: asset.categoryId } }) : null);
  if (asset.locationMode !== 'MOVING' || !category?.trackingEnabled)
    throw new HttpError(409, 'Pelacakan simulasi memerlukan Aset bergerak dan izin kategori Admin.');
}

async function assertTrackingSupply(tx, asset, mode = trackingMode(asset)) {
  if (mode !== 'SIMULATED') return;
  await tx.$queryRaw`SELECT id FROM assets WHERE id = ${asset.id}::uuid FOR UPDATE`;
  const current = await tx.asset.findUnique({ where: { id: asset.id }, include: { category: true } });
  if (!current || current.ownerId !== asset.ownerId)
    throw new HttpError(409, 'Stok pelacakan berubah. Muat ulang sebelum melanjutkan.');
  asset = current;
  await assertTrackingChoice(tx, { ...asset, trackingMode: mode });
  if (asset.inventoryPoolId)
    await tx.$queryRaw`SELECT id FROM inventory_pools WHERE id = ${asset.inventoryPoolId}::uuid FOR UPDATE`;
  const { requiredQuantity: required, registeredQuantity: count } = await trackingSupplyReadiness(tx, asset);
  if (count < required)
    throw new HttpError(
      409,
      `Siapkan unit pelacakan untuk seluruh stok terlebih dahulu (${count}/${required} unit).`
    );
}

async function trackingSupplyReadiness(tx, asset) {
  const pool = asset.inventoryPoolId
    ? await tx.inventoryPool.findUnique({ where: { id: asset.inventoryPoolId } })
    : null;
  const required = pool?.totalQuantity ?? asset.totalQuantity ?? 1;
  const where = asset.inventoryPoolId
    ? { asset: { is: { inventoryPoolId: asset.inventoryPoolId, ownerId: asset.ownerId } } }
    : { assetId: asset.id };
  const count = await tx.trackingUnit.count({ where: { ...where, retiredAt: null } });
  return { requiredQuantity: required, registeredQuantity: count, ready: count >= required };
}

module.exports = {
  trackingModeSchema,
  trackingMode,
  orderTrackingMode,
  trackingMetadata,
  assertTrackingChoice,
  assertTrackingSupply,
  trackingSupplyReadiness,
  assertTrackingMetadataInput
};
