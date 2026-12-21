const { z } = require('zod');
const { createHash } = require('crypto');
const { setTimeout: delay } = require('timers/promises');
const osm = require('./osm-geocoding');
const HttpError = require('../../utils/http-error');

const INDONESIA_BBOX = '95.0,-11.0,141.0,6.2';

const featureSchema = z.object({
  type: z.literal('Feature'),
  geometry: z.object({
    type: z.literal('Point'),
    coordinates: z.tuple([z.number().finite().min(-180).max(180), z.number().finite().min(-90).max(90)])
  }),
  properties: z.object({
    osm_id: z.union([z.number(), z.string()]).optional(),
    osm_type: z.string().optional(),
    name: z.string().max(300).optional(),
    street: z.string().max(300).optional(),
    housenumber: z.string().max(60).optional(),
    locality: z.string().max(200).optional(),
    district: z.string().max(200).optional(),
    city: z.string().max(200).optional(),
    county: z.string().max(200).optional(),
    state: z.string().max(200).optional(),
    postcode: z.union([z.string(), z.number()]).optional(),
    country: z.string().max(120).optional()
  })
});

const featureCollectionSchema = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(featureSchema).max(10)
});

const cache = new Map();
const inFlight = new Map();
let tail = Promise.resolve();
let queued = 0;
let lastStart = 0;

function formatFeature(feature) {
  const [longitude, latitude] = feature.geometry.coordinates;
  const props = feature.properties || {};
  const streetLine = [props.street, props.housenumber].filter(Boolean).join(' ').trim();
  const label = props.name || props.street || props.district || props.city || 'Lokasi';
  const rawParts = [
    props.name,
    streetLine,
    props.locality,
    props.district,
    props.city || props.county,
    props.state,
    props.postcode ? String(props.postcode) : null,
    props.country
  ].filter(Boolean);
  const seen = new Set();
  const addressParts = [];
  for (const part of rawParts) {
    const normalized = part.trim().toLowerCase();
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    addressParts.push(part.trim());
  }
  const id =
    props.osm_id !== undefined
      ? `${props.osm_type || 'osm'}-${props.osm_id}`
      : `${latitude.toFixed(6)},${longitude.toFixed(6)}`;
  return {
    id,
    label,
    address: addressParts.join(', ') || label,
    point: { latitude, longitude }
  };
}

async function requestPhoton(url, key, fallbackErrorMessage) {
  const cached = cache.get(key);
  if (cached && cached.until > Date.now()) return cached.value;
  if (inFlight.has(key)) return inFlight.get(key);
  if (queued >= 8) {
    throw new HttpError(429, 'Pencarian lokasi sedang ramai. Tunggu sebentar lalu coba lagi.');
  }
  queued++;
  const task = tail
    .catch(() => {})
    .then(async () => {
      const wait = Math.max(0, 300 - (Date.now() - lastStart));
      if (wait) await delay(wait);
      lastStart = Date.now();
      try {
        const response = await fetch(url, {
          headers: {
            'User-Agent': 'ImaniPrimaMarketplacePrototype/0.1 (interactive local QA geocoding)',
            Accept: 'application/json'
          },
          signal: AbortSignal.timeout(8000),
          redirect: 'error'
        });
        if (!response.ok) throw new Error('Provider unavailable');
        const body = await response.json();
        const parsed = featureCollectionSchema.safeParse(body);
        if (!parsed.success) throw new Error('Invalid provider result');
        if (cache.size >= 300) cache.delete(cache.keys().next().value);
        cache.set(key, { until: Date.now() + 15 * 60_000, value: parsed.data });
        return parsed.data;
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(503, fallbackErrorMessage);
      }
    });
  tail = task;
  inFlight.set(key, task);
  try {
    return await task;
  } finally {
    queued--;
    inFlight.delete(key);
  }
}

async function search(query, bias) {
  if (!osm.enabled()) {
    throw new HttpError(503, 'Pencarian OpenStreetMap belum diaktifkan pada lingkungan ini.');
  }
  const params = {
    q: query,
    limit: '5',
    bbox: INDONESIA_BBOX
  };
  if (bias && Number.isFinite(bias.latitude) && Number.isFinite(bias.longitude)) {
    params.lat = String(bias.latitude);
    params.lon = String(bias.longitude);
  }
  const url = new URL('/api', 'https://photon.komoot.io');
  url.search = new URLSearchParams(params).toString();
  const key = createHash('sha256').update(`search:${url.search}`).digest('hex');
  const data = await requestPhoton(
    url,
    key,
    'Pencarian OpenStreetMap belum dapat dihubungi. Coba lagi atau pilih titik di peta.'
  );
  return data.features.slice(0, 5).map(formatFeature);
}

async function reverse(point) {
  if (!osm.enabled()) return null;
  const lat = Number(point?.latitude);
  const lon = Number(point?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const params = {
    lat: String(lat),
    lon: String(lon)
  };
  const url = new URL('/reverse', 'https://photon.komoot.io');
  url.search = new URLSearchParams(params).toString();
  const key = createHash('sha256')
    .update(`reverse:${lat.toFixed(5)},${lon.toFixed(5)}`)
    .digest('hex');
  try {
    const data = await requestPhoton(url, key, 'Reverse lookup unavailable.');
    return data.features[0]?.properties || null;
  } catch {
    return null;
  }
}

module.exports = { search, reverse, formatFeature };
