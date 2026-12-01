const { z } = require('zod');
const env = require('../../config/env');
const HttpError = require('../../utils/http-error');
const regions = require('../regions/region.service');
const osm = require('./osm-geocoding');
const links = require('./google-maps-link');

const pointSchema = z
  .object({
    latitude: z.coerce.number().finite().min(-90).max(90),
    longitude: z.coerce.number().finite().min(-180).max(180)
  })
  .strict();
const querySchema = z.object({ query: z.string().trim().min(3).max(200) }).strict();

function configuration() {
  const enabled = env.mapsProvider === 'google' && Boolean(env.googleMapTilesBrowserKey);
  return {
    provider: enabled ? 'google' : 'osm',
    browserKey: enabled ? env.googleMapTilesBrowserKey : null,
    searchEnabled: enabled ? Boolean(env.googleMapsServerKey) : osm.enabled()
  };
}

function validate(schema, input) {
  // Query arrays/objects must not be coerced to scalar coordinates.
  if (Object.values(input).some((value) => typeof value !== 'string' || !value.trim()))
    throw new HttpError(400, 'Parameter lokasi tidak valid.');
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, 'Isi alamat minimal 3 karakter atau koordinat yang valid.');
  return parsed.data;
}

async function googleRequest(url, options = {}) {
  if (!configuration().searchEnabled)
    throw new HttpError(503, 'Pencarian Google Maps belum dikonfigurasi. Pilih peta atau isi alamat manual.');
  try {
    const response = await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(8000),
      redirect: 'error'
    });
    if (!response.ok) throw new Error('Provider unavailable');
    return await response.json();
  } catch {
    // Never pass provider error bodies/URLs (which can contain the server key) to logs or clients.
    throw new HttpError(503, 'Google Maps belum dapat dihubungi. Coba lagi atau isi lokasi manual.');
  }
}

async function search(input) {
  const { query } = validate(querySchema, input);
  if (configuration().provider === 'osm') {
    return (await osm.search(query)).map((place) => ({
      id: String(place.place_id),
      label: place.name || place.display_name.split(',')[0],
      address: place.display_name,
      point: { latitude: place.lat, longitude: place.lon }
    }));
  }
  const body = await googleRequest('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': env.googleMapsServerKey,
      'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.location'
    },
    body: JSON.stringify({ textQuery: query, languageCode: 'id', regionCode: 'ID', pageSize: 5 })
  });
  return (body.places || [])
    .filter((place) => pointSchema.safeParse(place.location).success)
    .map((place) => ({
      id: place.id,
      label: place.displayName?.text || place.formattedAddress,
      address: place.formattedAddress,
      point: place.location
    }));
}

function normalized(value) {
  return value
    .toLocaleLowerCase('id')
    .replace(/[.,]/g, '')
    .replace(/\badministrasi\b/g, '')
    .replace(/^(dki|daerah khusus ibukota)\s+jakarta$/, 'jakarta')
    .replace(/^(kecamatan|kec|kelurahan|kel|desa)\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function matchAddress(components, formattedAddress) {
  const names = (type) =>
    components
      .filter((part) => part.types?.includes(type))
      .flatMap((part) => [part.long_name, part.short_name])
      .filter(Boolean)
      .map(normalized);
  const country = components.find((part) => part.types?.includes('country'));
  if (country?.short_name !== 'ID') return null;
  const suggestion = { street: formattedAddress.slice(0, 300) };
  const levels = [
    ['provinces', 'administrative_area_level_1', 'province'],
    ['regencies', 'administrative_area_level_2', 'regency'],
    ['districts', 'administrative_area_level_3', 'district'],
    ['villages', 'administrative_area_level_4', 'village']
  ];
  let parent = '';
  for (const [level, type, field] of levels) {
    const candidates = names(type);
    let items;
    try {
      items = await regions.listRegions(level, parent);
    } catch {
      break;
    }
    let matches = items.filter((item) => candidates.includes(normalized(item.name)));
    if (!matches.length && field === 'regency') {
      const withoutKind = (value) => normalized(value).replace(/^(kota|kabupaten)\s+/, '');
      matches = items.filter((item) =>
        candidates.some((name) => withoutKind(name) === withoutKind(item.name))
      );
    }
    if (matches.length !== 1) break;
    const selected = matches[0];
    suggestion[field] = selected.name;
    suggestion[`${field}Code`] = selected.code;
    parent = selected.code;
  }
  return suggestion;
}

async function reverse(input) {
  const point = validate(pointSchema, input);
  if (configuration().provider === 'osm') {
    const place = await osm.reverse(point);
    if (!place) return { point, label: null, address: null };
    const address = place.address || {};
    const admin = place.admin || {};
    const components = [{ short_name: address.country_code?.toUpperCase(), types: ['country'] }];
    const levels = [
      ['administrative_area_level_1', [admin.level4, address.state, address.region, address.city]],
      ['administrative_area_level_2', [admin.level5, address.city, address.county, address.city_district]],
      [
        'administrative_area_level_3',
        [admin.level6, address.city_district, address.district, address.municipality, address.suburb]
      ],
      [
        'administrative_area_level_4',
        [
          admin.level7,
          address.village,
          address.suburb,
          address.quarter,
          address.neighbourhood,
          address.locality
        ]
      ]
    ];
    for (const [type, values] of levels)
      for (const value of values.filter(Boolean)) components.push({ long_name: value, types: [type] });
    const street = [address.road, address.house_number].filter(Boolean).join(' ');
    return { point, label: place.display_name, address: await matchAddress(components, street) };
  }
  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
  url.search = new URLSearchParams({
    latlng: `${point.latitude},${point.longitude}`,
    language: 'id',
    key: env.googleMapsServerKey || ''
  }).toString();
  const body = await googleRequest(url);
  if (body.status === 'ZERO_RESULTS') return { point, label: null, address: null };
  if (body.status !== 'OK' || !body.results?.length)
    throw new HttpError(503, 'Alamat titik ini belum dapat dibaca. Isi wilayah dan alamat manual.');
  const result = body.results[0];
  return {
    point,
    label: result.formatted_address,
    address: await matchAddress(result.address_components || [], result.formatted_address || '')
  };
}

module.exports = { configuration, search, reverse, matchAddress, resolveLink: links.resolve };
