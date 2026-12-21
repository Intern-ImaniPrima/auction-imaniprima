const { z } = require('zod');
const env = require('../../config/env');
const HttpError = require('../../utils/http-error');
const regions = require('../regions/region.service');
const osm = require('./osm-geocoding');
const photon = require('./photon-geocoding');
const links = require('./google-maps-link');

const pointSchema = z
  .object({
    latitude: z.coerce.number().finite().min(-90).max(90),
    longitude: z.coerce.number().finite().min(-180).max(180)
  })
  .strict();
const querySchema = z
  .object({
    query: z.string().trim().min(3).max(200),
    mode: z.enum(['autocomplete', 'search']).optional(),
    regionHint: z.string().trim().min(2).max(120).optional(),
    latitude: z.coerce.number().finite().min(-90).max(90).optional(),
    longitude: z.coerce.number().finite().min(-180).max(180).optional()
  })
  .strict()
  .refine((data) => (data.latitude === undefined) === (data.longitude === undefined), {
    message: 'Koordinat bias harus lengkap.'
  });

function configuration() {
  const enabled = env.mapsProvider === 'google' && Boolean(env.googleMapTilesBrowserKey);
  return {
    provider: enabled ? 'google' : 'osm',
    browserKey: enabled ? env.googleMapTilesBrowserKey : null,
    searchEnabled: enabled ? Boolean(env.googleMapsServerKey) : osm.enabled()
  };
}

function validate(schema, input) {
  const entries = Object.entries(input || {}).filter(([, value]) => value !== undefined);
  // Query arrays/objects must not be coerced to scalar coordinates.
  if (entries.some(([, value]) => typeof value !== 'string' || !value.trim()))
    throw new HttpError(400, 'Parameter lokasi tidak valid.');
  const parsed = schema.safeParse(Object.fromEntries(entries));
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

function normalizeIndonesianQuery(rawQuery) {
  let normalized = String(rawQuery || '')
    .replace(/[()|]+/g, ' ')
    .replace(/\s+-\s+/g, ' ')
    .replace(/,/g, ' ')
    .replace(/\//g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const expansions = [
    [/\b(?:jln|jl)\.?(?=\s|$)/gi, 'Jalan'],
    [/\bgg\.?(?=\s|$)/gi, 'Gang'],
    [/\bkec\.?(?=\s|$)/gi, 'Kecamatan'],
    [/\bkel\.?(?=\s|$)/gi, 'Kelurahan'],
    [/\bkab\.?(?=\s|$)/gi, 'Kabupaten'],
    [/\bno\.?(?=\s|\d|$)/gi, 'No'],
    [/\btangsel\b/gi, 'Tangerang Selatan'],
    [/\bjaksel\b/gi, 'Jakarta Selatan'],
    [/\bjakpus\b/gi, 'Jakarta Pusat'],
    [/\bjakbar\b/gi, 'Jakarta Barat'],
    [/\bjaktim\b/gi, 'Jakarta Timur'],
    [/\bjakut\b/gi, 'Jakarta Utara']
  ];
  for (const [pattern, replacement] of expansions) {
    normalized = normalized.replace(pattern, replacement);
  }
  normalized = normalized.replace(/\s+/g, ' ').trim();

  const housePattern = /\b(?:No\s+\d+[A-Za-z0-9/-]*|Blok\s+[A-Za-z0-9/-]+(?:\s+No\s+\d+[A-Za-z0-9/-]*)?)\b/i;
  const match = normalized.match(housePattern);
  const houseNumber = match ? match[0].trim() : null;
  const stripped = houseNumber
    ? normalized.replace(houseNumber, ' ').replace(/\s+/g, ' ').trim()
    : normalized;
  const withoutHouseNumber = houseNumber && stripped.length >= 3 && stripped !== normalized ? stripped : null;

  return { normalized, withoutHouseNumber, houseNumber };
}

function appendRegionHint(query, regionHint) {
  if (!regionHint) return query;
  const cleanedParts = regionHint
    .split(',')
    .map((part) => part.replace(/^(kota administrasi|kota|kabupaten)\s+/i, '').trim())
    .filter((part) => part.length >= 2);
  if (!cleanedParts.length) return query;
  const lowerQuery = query.toLowerCase();
  const alreadyPresent = cleanedParts.some((part) => lowerQuery.includes(part.toLowerCase()));
  return alreadyPresent ? query : `${query} ${cleanedParts.join(' ')}`;
}

function deduplicatePlaces(places) {
  const seen = new Set();
  const output = [];
  for (const place of places) {
    const key = `${Math.round(place.point.latitude * 1e4)},${Math.round(place.point.longitude * 1e4)}:${String(place.label || '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(place);
    if (output.length >= 5) break;
  }
  return output;
}

async function mapOsmPlaces(query) {
  return (await osm.search(query)).map((place) => ({
    id: String(place.place_id),
    label: place.name || place.display_name.split(',')[0],
    address: place.display_name,
    point: { latitude: place.lat, longitude: place.lon }
  }));
}

async function search(input) {
  const { query, regionHint, latitude, longitude } = validate(querySchema, input);
  if (configuration().provider === 'osm') {
    const { normalized, withoutHouseNumber, houseNumber } = normalizeIndonesianQuery(query);
    const primaryQuery = appendRegionHint(normalized, regionHint);
    const fallbackQuery = withoutHouseNumber ? appendRegionHint(withoutHouseNumber, regionHint) : null;
    const bias = latitude !== undefined && longitude !== undefined ? { latitude, longitude } : undefined;

    let photonFailed = false;
    let osmFailed = false;
    let lastError = null;
    let usedFallbackQuery = false;
    let results = [];

    try {
      results = await photon.search(primaryQuery, bias);
    } catch (error) {
      photonFailed = true;
      lastError = error;
    }

    if (!results.length && fallbackQuery && !photonFailed) {
      try {
        const fallbackResults = await photon.search(fallbackQuery, bias);
        if (fallbackResults.length) {
          results = fallbackResults;
          usedFallbackQuery = true;
        }
      } catch (error) {
        photonFailed = true;
        lastError = error;
      }
    }

    if (!results.length) {
      try {
        results = await mapOsmPlaces(primaryQuery);
      } catch (error) {
        osmFailed = true;
        lastError = error;
      }
    }

    if (!results.length && fallbackQuery && !osmFailed) {
      try {
        const fallbackResults = await mapOsmPlaces(fallbackQuery);
        if (fallbackResults.length) {
          results = fallbackResults;
          usedFallbackQuery = true;
        }
      } catch (error) {
        osmFailed = true;
        lastError = error;
      }
    }

    if (!results.length && photonFailed && osmFailed && lastError instanceof HttpError) {
      throw lastError;
    }

    const deduplicated = deduplicatePlaces(results);
    return houseNumber
      ? deduplicated.map((item) =>
          usedFallbackQuery ||
          !String(item.address || '')
            .toLowerCase()
            .includes(houseNumber.toLowerCase())
            ? { ...item, streetHint: houseNumber }
            : item
        )
      : deduplicated;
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

const PROVINCE_ALIASES = {
  'dki jakarta': 'jakarta',
  'daerah khusus ibukota jakarta': 'jakarta',
  'special capital region of jakarta': 'jakarta',
  'jakarta raya': 'jakarta',
  'di yogyakarta': 'yogyakarta',
  diy: 'yogyakarta',
  'daerah istimewa yogyakarta': 'yogyakarta',
  'special region of yogyakarta': 'yogyakarta',
  'nanggroe aceh darussalam': 'aceh',
  'aceh darussalam': 'aceh',
  'kep bangka belitung': 'bangka belitung',
  'kepulauan bangka belitung': 'bangka belitung',
  'kep riau': 'kepulauan riau',
  'west java': 'jawa barat',
  'central java': 'jawa tengah',
  'east java': 'jawa timur',
  'north sumatra': 'sumatera utara',
  'south sumatra': 'sumatera selatan',
  'west sumatra': 'sumatera barat',
  'south sulawesi': 'sulawesi selatan',
  'north sulawesi': 'sulawesi utara',
  'east kalimantan': 'kalimantan timur',
  'west kalimantan': 'kalimantan barat',
  'south kalimantan': 'kalimantan selatan',
  'central kalimantan': 'kalimantan tengah',
  'north kalimantan': 'kalimantan utara'
};

function normalized(value) {
  const cleaned = String(value || '')
    .toLocaleLowerCase('id')
    .replace(/[-/]/g, ' ')
    .replace(/[.,'`]/g, '')
    .replace(/\badministrasi\b/g, '')
    .replace(/^(provinsi|prov)\s+/, '')
    .replace(/^(kecamatan|kec|kelurahan|kel|desa|kampung|nagari|gampong|pekon|distrik)\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return PROVINCE_ALIASES[cleaned] || cleaned;
}

function matchByField(items, candidates, field) {
  if (!candidates.length || !items.length) return [];
  let matches = items.filter((item) => candidates.includes(normalized(item.name)));
  if (!matches.length && field === 'regency') {
    const withoutKind = (value) => normalized(value).replace(/^(kota|kabupaten|kab)\s+/, '');
    matches = items.filter((item) => candidates.some((name) => withoutKind(name) === withoutKind(item.name)));
  }
  if (!matches.length && (field === 'district' || field === 'village')) {
    const compact = (value) => normalized(value).replace(/\s+/g, '');
    const compactCandidates = candidates.map(compact);
    matches = items.filter((item) => compactCandidates.includes(compact(item.name)));
  }
  if (!matches.length && field === 'village') {
    const baseCandidates = candidates
      .map((candidate) => candidate.replace(/\s+lama$/, ''))
      .filter((candidate, index) => candidate !== candidates[index] && candidate.length >= 3);
    if (baseCandidates.length) {
      matches = items.filter((item) => baseCandidates.includes(normalized(item.name)));
    }
  }
  return matches;
}

async function recoverDistrictByUniqueVillage(districts, villageCandidates) {
  const found = [];
  for (let index = 0; index < districts.length; index += 5) {
    const batch = districts.slice(index, index + 5);
    const batchMatches = await Promise.all(
      batch.map(async (district) => {
        try {
          const villages = await regions.listRegions('villages', district.code);
          return matchByField(villages, villageCandidates, 'village').map((village) => ({
            district,
            village
          }));
        } catch {
          return [];
        }
      })
    );
    for (const entries of batchMatches) {
      found.push(...entries);
      if (found.length > 1) return null;
    }
  }
  return found.length === 1 ? found[0] : null;
}

function isAdministrativeLabel(label, matched) {
  const trimmed = String(label || '').trim();
  if (!trimmed || /^(rt|rw)\s*0*\d+/i.test(trimmed)) return true;
  const candidate = normalized(trimmed);
  if (!candidate || candidate === 'indonesia') return true;
  const regencyName = matched.regency
    ? normalized(matched.regency).replace(/^(kota|kabupaten|kab)\s+/, '')
    : null;
  const adminNames = [matched.province, matched.regency, matched.district, matched.village]
    .filter(Boolean)
    .map(normalized);
  if (regencyName) adminNames.push(regencyName);
  return adminNames.includes(candidate);
}

function extractPreDistrictSegments(displayName, districtName, excludedValues) {
  if (!displayName || !districtName) return [];
  const compactDistrict = normalized(districtName).replace(/\s+/g, '');
  const segments = String(displayName)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const districtIndex = segments.findIndex(
    (part) => normalized(part).replace(/\s+/g, '') === compactDistrict
  );
  if (districtIndex <= 0) return [];
  const excluded = new Set(['indonesia', compactDistrict]);
  for (const value of excludedValues) {
    if (!value) continue;
    const norm = normalized(value);
    if (norm) excluded.add(norm);
    const noKind = norm.replace(/^(kota|kabupaten|kab)\s+/, '');
    if (noKind) excluded.add(noKind);
  }
  return segments.slice(0, districtIndex).filter((part) => {
    if (/^\d{4,6}$/.test(part) || /^(rt|rw)\s*0*\d+/i.test(part)) return false;
    const norm = normalized(part);
    return norm.length >= 3 && !excluded.has(norm) && !excluded.has(norm.replace(/\s+/g, ''));
  });
}

function pushLevelCandidates(components, levels) {
  for (const [type, values] of levels) {
    for (const value of values.filter(Boolean)) components.push({ long_name: value, types: [type] });
  }
}

function cityCandidates(value, prefix) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return [];
  const primary = trimmed.split(',')[0].trim();
  const output = [trimmed];
  if (primary && primary !== trimmed) output.push(primary);
  if (primary && !/^(kota|kabupaten|kab)\b/i.test(primary)) output.unshift(`${prefix} ${primary}`);
  return output;
}

async function resolveUniqueVillage(districtCode, candidateStrings) {
  const candidates = candidateStrings.map(normalized).filter((value) => value.length >= 3);
  if (!candidates.length) return null;
  try {
    const villages = await regions.listRegions('villages', districtCode);
    const matches = matchByField(villages, candidates, 'village');
    return matches.length === 1 ? matches[0] : null;
  } catch {
    return null;
  }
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
    const matches = matchByField(items, candidates, field);
    if (matches.length === 0 && field === 'district' && items.length > 0 && items.length <= 40) {
      const villageCandidates = names('administrative_area_level_4');
      if (villageCandidates.length > 0) {
        const recovered = await recoverDistrictByUniqueVillage(items, villageCandidates);
        if (recovered) {
          suggestion.district = recovered.district.name;
          suggestion.districtCode = recovered.district.code;
          suggestion.village = recovered.village.name;
          suggestion.villageCode = recovered.village.code;
        }
      }
      break;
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
    pushLevelCandidates(components, [
      ['administrative_area_level_1', [admin.level4, address.state, address.region, address.city]],
      [
        'administrative_area_level_2',
        [
          admin.level5,
          admin.level6,
          ...cityCandidates(address.city, 'Kota'),
          ...cityCandidates(address.county, 'Kabupaten'),
          address.city_district
        ]
      ],
      [
        'administrative_area_level_3',
        [
          admin.level6,
          admin.level7,
          address.city_district,
          address.district,
          address.municipality,
          address.suburb
        ]
      ],
      [
        'administrative_area_level_4',
        [
          admin.level7,
          admin.level8,
          address.village,
          address.district,
          address.suburb,
          address.quarter,
          address.neighbourhood,
          address.locality
        ]
      ]
    ]);
    const street = [address.road, address.house_number].filter(Boolean).join(' ');
    let matched = await matchAddress(components, street);
    let photonProps;
    const getPhotonProps = async () => {
      if (photonProps === undefined) {
        photonProps = await photon.reverse(point).catch(() => null);
      }
      return photonProps;
    };

    if (matched && !matched.districtCode) {
      const extra = await getPhotonProps();
      if (extra) {
        pushLevelCandidates(components, [
          ['administrative_area_level_1', [extra.state]],
          [
            'administrative_area_level_2',
            [...cityCandidates(extra.city, 'Kota'), ...cityCandidates(extra.county, 'Kabupaten')]
          ],
          ['administrative_area_level_3', [extra.district]],
          ['administrative_area_level_4', [extra.district, extra.locality]]
        ]);
        matched = (await matchAddress(components, street)) || matched;
      }
    }

    if (matched && matched.districtCode && !matched.villageCode) {
      const preDistrict = extractPreDistrictSegments(place.display_name, matched.district, [
        street,
        address.road,
        place.name,
        matched.province,
        matched.regency
      ]);
      let village = await resolveUniqueVillage(matched.districtCode, preDistrict);
      if (!village) {
        const extra = await getPhotonProps();
        if (extra) {
          const photonCandidates = [extra.district, extra.locality].filter(
            (value) => value && normalized(value) !== normalized(matched.district)
          );
          village = await resolveUniqueVillage(matched.districtCode, photonCandidates);
        }
      }
      if (village) {
        matched.village = village.name;
        matched.villageCode = village.code;
      }
    }

    if (matched && !matched.street && place.name && !isAdministrativeLabel(place.name, matched)) {
      matched.street = place.name.trim().slice(0, 300);
    }
    return { point, label: place.display_name, address: matched };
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

module.exports = {
  configuration,
  search,
  reverse,
  matchAddress,
  normalizeIndonesianQuery,
  resolveLink: links.resolve
};
