const { z } = require('zod');
const { createHash } = require('crypto');
const { setTimeout: delay } = require('timers/promises');
const env = require('../../config/env');
const HttpError = require('../../utils/http-error');

const resultSchema = z.object({
  place_id: z.union([z.number(), z.string()]),
  lat: z.coerce.number().finite().min(-90).max(90),
  lon: z.coerce.number().finite().min(-180).max(180),
  display_name: z.string().min(1).max(3000),
  name: z.string().max(300).optional(),
  address: z.record(z.string(), z.string()).optional()
});
const reverseSchema = z.object({
  type: z.literal('FeatureCollection'),
  features: z
    .array(
      z.object({
        properties: z.object({
          geocoding: z.object({
            place_id: z.union([z.number(), z.string()]),
            label: z.string().min(1).max(3000),
            name: z.string().max(300).optional(),
            country_code: z.string().optional(),
            street: z.string().optional(),
            housenumber: z.string().optional(),
            state: z.string().optional(),
            county: z.string().optional(),
            city: z.string().optional(),
            district: z.string().optional(),
            locality: z.string().optional(),
            admin: z.record(z.string(), z.string()).optional()
          })
        }),
        geometry: z.object({
          type: z.literal('Point'),
          coordinates: z.tuple([z.number().finite().min(-180).max(180), z.number().finite().min(-90).max(90)])
        })
      })
    )
    .max(1)
});
const cache = new Map();
const inFlight = new Map();
let tail = Promise.resolve();
let queued = 0;
let lastStart = 0;

function enabled() {
  return env.osmGeocodingEnabled === true && env.nodeEnv === 'development';
}

async function lookup(path, parameters) {
  if (!enabled()) throw new HttpError(503, 'Pencarian OpenStreetMap belum diaktifkan pada lingkungan ini.');
  const key = createHash('sha256')
    .update(path + JSON.stringify(parameters))
    .digest('hex');
  const cached = cache.get(key);
  if (cached && cached.until > Date.now()) return cached.value;
  if (inFlight.has(key)) return inFlight.get(key);
  if (queued >= 5) throw new HttpError(429, 'Pencarian lokasi sedang ramai. Tunggu sebentar lalu coba lagi.');
  queued++;
  const task = tail
    .catch(() => {})
    .then(async () => {
      const wait = Math.max(0, 1100 - (Date.now() - lastStart));
      if (wait) await delay(wait);
      lastStart = Date.now();
      try {
        const url = new URL(path, 'https://nominatim.openstreetmap.org');
        url.search = new URLSearchParams({
          format: 'jsonv2',
          'accept-language': 'id',
          ...parameters
        }).toString();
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
        const parsed =
          path === '/search'
            ? z.array(resultSchema).max(5).safeParse(body)
            : reverseSchema.nullable().safeParse(body?.error ? null : body);
        if (!parsed.success) throw new Error('Invalid provider result');
        if (cache.size >= 200) cache.delete(cache.keys().next().value);
        cache.set(key, { until: Date.now() + 15 * 60_000, value: parsed.data });
        return parsed.data;
      } catch {
        throw new HttpError(
          503,
          'Pencarian OpenStreetMap belum dapat dihubungi. Coba lagi atau pilih titik di peta.'
        );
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

const search = (query) =>
  lookup('/search', { q: query, countrycodes: 'id', limit: '5', addressdetails: '0' });
const reverse = async (point) => {
  const body = await lookup('/reverse', {
    format: 'geocodejson',
    lat: String(point.latitude),
    lon: String(point.longitude),
    addressdetails: '1',
    zoom: '18'
  });
  const feature = body?.features[0];
  if (!feature) return null;
  const value = feature.properties.geocoding;
  return {
    place_id: value.place_id,
    lat: feature.geometry.coordinates[1],
    lon: feature.geometry.coordinates[0],
    display_name: value.label,
    name: value.name,
    admin: value.admin || {},
    address: {
      country_code: value.country_code,
      state: value.state,
      county: value.county,
      city: value.city,
      district: value.district,
      locality: value.locality,
      road: value.street,
      house_number: value.housenumber
    }
  };
};

module.exports = { enabled, search, reverse };
