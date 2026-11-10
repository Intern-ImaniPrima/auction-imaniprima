const { z } = require('zod');
const HttpError = require('../../utils/http-error');

const LOCATION_MODES = Object.freeze({ FIXED: 'FIXED', MOVING: 'MOVING' });
const mapPointSchema = z
  .object({
    latitude: z.number().finite().min(-90).max(90),
    longitude: z.number().finite().min(-180).max(180)
  })
  .strict();
const locationFields = {
  locationMode: z.enum(Object.values(LOCATION_MODES)).optional(),
  mapPoint: mapPointSchema.nullable().optional()
};
const locationInputSchema = z.object(locationFields);

function locationData(payload) {
  const result = locationInputSchema.safeParse(payload);
  if (!result.success) {
    throw new HttpError(400, 'Pilih mode lokasi dan titik peta dengan latitude/longitude yang valid.');
  }
  const { locationMode, mapPoint } = result.data;
  return {
    ...(locationMode === undefined ? {} : { locationMode }),
    ...(mapPoint === undefined
      ? {}
      : { locationLatitude: mapPoint?.latitude ?? null, locationLongitude: mapPoint?.longitude ?? null })
  };
}

// Public discovery gets the same coarse 0.02-degree grid as simulated fleet tracking.
function serializeListingLocation(asset, exact = false) {
  const hasPoint = asset.locationLatitude != null && asset.locationLongitude != null;
  const coordinate = (value) => (exact ? Number(value) : Math.round(Number(value) * 50) / 50);
  return {
    locationMode: asset.locationMode || LOCATION_MODES.FIXED,
    mapPoint: hasPoint
      ? { latitude: coordinate(asset.locationLatitude), longitude: coordinate(asset.locationLongitude) }
      : null,
    mapPointPrecision: hasPoint ? (exact ? 'EXACT' : 'APPROXIMATE') : null
  };
}

async function assertLocationChange(tx, assetId, payload) {
  if (payload.locationMode !== LOCATION_MODES.FIXED) return;
  // The same resource lock as tracking.create prevents a marker appearing between count and update.
  await tx.$queryRaw`SELECT id FROM assets WHERE id = CAST(${assetId} AS uuid) FOR UPDATE`;
  const active = await tx.trackingUnit.count({ where: { assetId, retiredAt: null } });
  if (active) {
    throw new HttpError(
      409,
      'Pensiunkan unit pelacakan aktif sebelum mengubah aset menjadi lokasi tetap. Pelacakan pesanan tidak dihapus otomatis.'
    );
  }
}

module.exports = {
  LOCATION_MODES,
  locationFields,
  locationData,
  serializeListingLocation,
  assertLocationChange
};
