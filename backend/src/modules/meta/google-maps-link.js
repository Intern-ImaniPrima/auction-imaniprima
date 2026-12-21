const { z } = require('zod');
const HttpError = require('../../utils/http-error');
const GOOGLE_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'www.google.com',
  'google.com',
  'maps.google.com',
  'www.google.co.id',
  'google.co.id'
]);
const OSM_HOSTS = new Set(['osm.org', 'www.openstreetmap.org', 'openstreetmap.org']);
const HOSTS = new Set([...GOOGLE_HOSTS, ...OSM_HOSTS]);

function extractRawLink(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed || /^https?:\/\/\S+$/i.test(trimmed)) return trimmed;
  const httpsMatch = trimmed.match(/https:\/\/[^\s]+/i);
  if (httpsMatch) return httpsMatch[0].replace(/[.,;)>]+$/, '');
  const httpMatch = trimmed.match(/http:\/\/[^\s]+/i);
  return httpMatch ? httpMatch[0].replace(/[.,;)>]+$/, '') : trimmed;
}

function checkedUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(400, 'Tautan Google Maps tidak valid.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !HOSTS.has(url.hostname)) {
    throw new HttpError(400, 'Gunakan tautan HTTPS Google Maps yang valid.');
  }
  if (url.hostname === 'osm.org') {
    if (!url.pathname.startsWith('/go/')) {
      throw new HttpError(400, 'Gunakan tautan HTTPS Google Maps yang valid.');
    }
    return url;
  }
  if (OSM_HOSTS.has(url.hostname)) {
    const hasMarker = url.pathname === '/' && url.searchParams.has('mlat') && url.searchParams.has('mlon');
    if (!url.pathname.startsWith('/go/') && url.pathname !== '/search' && !hasMarker) {
      throw new HttpError(400, 'Gunakan tautan HTTPS Google Maps yang valid.');
    }
    return url;
  }
  if (
    url.hostname === 'goo.gl'
      ? !url.pathname.startsWith('/maps/')
      : url.hostname !== 'maps.app.goo.gl' &&
        url.hostname !== 'maps.google.com' &&
        !url.pathname.startsWith('/maps')
  ) {
    throw new HttpError(400, 'Gunakan tautan HTTPS Google Maps yang valid.');
  }
  return url;
}

function safeDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function isShortLink(url) {
  return (
    url.hostname === 'maps.app.goo.gl' ||
    url.hostname === 'goo.gl' ||
    url.hostname === 'osm.org' ||
    (OSM_HOSTS.has(url.hostname) && url.pathname.startsWith('/go/'))
  );
}

function extract(url) {
  let path;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    throw new HttpError(400, 'Tautan Google Maps tidak valid.');
  }
  const number = '-?\\d+(?:\\.\\d+)?';
  const pair = (text) => {
    if (!text) return null;
    const cleaned = text.replace(/\+/g, ' ').trim().replace(/^loc:/i, '').trim();
    const match = cleaned.match(new RegExp(`^(${number})\\s*,\\s*(${number})$`));
    if (!match) return null;
    const latitude = Number(match[1]);
    const longitude = Number(match[2]);
    return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
  };

  if (OSM_HOSTS.has(url.hostname)) {
    const osmPoint =
      url.searchParams.has('mlat') && url.searchParams.has('mlon')
        ? pair(`${url.searchParams.get('mlat')},${url.searchParams.get('mlon')}`)
        : null;
    if (osmPoint) return { point: osmPoint, query: null };
    if (url.pathname === '/search') {
      const osmQuery = url.searchParams.get('query')?.trim();
      if (osmQuery && osmQuery.length >= 3) return { point: null, query: osmQuery.slice(0, 200) };
    }
    return { point: null, query: null };
  }

  for (const key of ['query', 'q', 'll', 'center', 'destination']) {
    const paramPoint = pair(url.searchParams.get(key));
    if (paramPoint) return { point: paramPoint, query: null };
  }

  const markerRegex = new RegExp(`!3d(${number})!4d(${number})`);
  const markerSource = [path, safeDecode(url.search), safeDecode(url.hash)].find((part) =>
    markerRegex.test(part)
  );
  const marker = markerSource?.match(markerRegex);
  if (marker) {
    const markerPoint = pair(`${marker[1]},${marker[2]}`);
    if (markerPoint) return { point: markerPoint, query: null };
  }

  const spacedPath = path.replace(/\+/g, ' ');
  const searchPathMatch = spacedPath.match(new RegExp(`\\/maps\\/search\\/(${number})\\s*,\\s*(${number})`));
  if (searchPathMatch) {
    const searchPoint = pair(`${searchPathMatch[1]},${searchPathMatch[2]}`);
    if (searchPoint) return { point: searchPoint, query: null };
  }

  // Extract @lat,lng ONLY when preceded by /maps/place/<PlaceName>/, never bare /maps/@lat,lng.
  const placePointMatch = path.match(
    new RegExp(`\\/maps\\/place\\/[^/]+\\/@(${number}),(${number})(?:,|\\/|$)`)
  );
  if (placePointMatch) {
    const placePoint = pair(`${placePointMatch[1]},${placePointMatch[2]}`);
    if (placePoint) return { point: placePoint, query: null };
  }

  const rawQuery = url.searchParams.get('query') || url.searchParams.get('q');
  const place = (path.match(/\/maps\/place\/([^/]+)/)?.[1] || '').replace(/\+/g, ' ').trim();
  const cleanQuery = rawQuery && !/^(loc:|place_id:|https?:)/i.test(rawQuery.trim()) ? rawQuery.trim() : '';
  const text = cleanQuery || (place && !place.startsWith('@') ? place : '');
  return { point: null, query: text && text.length >= 3 ? text.slice(0, 200) : null };
}

async function fetchHop(url) {
  let response = await fetch(url, {
    method: 'HEAD',
    redirect: 'manual',
    signal: AbortSignal.timeout(5000)
  });
  const hasRedirect = response.status >= 300 && response.status < 400 && response.headers.get('location');
  if (!hasRedirect && (response.status === 405 || response.status === 403)) {
    response.body?.cancel?.().catch(() => {});
    response = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(5000)
    });
  }
  response.body?.cancel?.().catch(() => {});
  return response;
}

async function resolve(input) {
  const parsed = z
    .object({ url: z.string().min(10).max(2000) })
    .strict()
    .safeParse(input);
  if (!parsed.success) throw new HttpError(400, 'Tautan Google Maps tidak valid.');
  let url = checkedUrl(extractRawLink(parsed.data.url));
  const direct = extract(url);
  if (direct.point || (direct.query && !isShortLink(url))) return direct;
  for (let hop = 0; hop < 5; hop++) {
    let response;
    try {
      response = await fetchHop(url);
    } catch {
      throw new HttpError(
        503,
        'Tautan Maps belum dapat dibuka. Coba tautan lengkap atau salin koordinat titik.'
      );
    }
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      url = checkedUrl(new URL(location, url).href);
      const result = extract(url);
      if (result.point || (result.query && !isShortLink(url))) return result;
      continue;
    }
    break;
  }
  throw new HttpError(
    422,
    'Tautan ini belum memberikan titik atau nama tempat. Buka Maps dan salin tautan tempat yang dipilih, bukan tampilan peta.'
  );
}

module.exports = { resolve, checkedUrl, extract, extractRawLink };
