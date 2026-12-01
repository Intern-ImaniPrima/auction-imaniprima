const { z } = require('zod');
const HttpError = require('../../utils/http-error');
const HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'www.google.com',
  'google.com',
  'maps.google.com',
  'www.google.co.id',
  'google.co.id'
]);

function checkedUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(400, 'Tautan Google Maps tidak valid.');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !HOSTS.has(url.hostname) ||
    (url.hostname === 'goo.gl'
      ? !url.pathname.startsWith('/maps/')
      : url.hostname !== 'maps.app.goo.gl' &&
        url.hostname !== 'maps.google.com' &&
        !url.pathname.startsWith('/maps'))
  )
    throw new HttpError(400, 'Gunakan tautan HTTPS Google Maps yang valid.');
  return url;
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
    const match = text?.match(new RegExp(`^\\s*(${number})\\s*,\\s*(${number})\\s*$`));
    if (!match) return null;
    const latitude = Number(match[1]);
    const longitude = Number(match[2]);
    return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
  };
  const query = url.searchParams.get('query') || url.searchParams.get('q');
  const marker = path.match(new RegExp(`!3d(${number})!4d(${number})`));
  const point = pair(query) || (marker ? pair(`${marker[1]},${marker[2]}`) : null);
  if (point) return { point, query: null };
  const place = (path.match(/\/maps\/place\/([^/]+)/)?.[1] || '').replace(/\+/g, ' ').trim();
  const text = query && !/^(place_id:|https?:)/i.test(query) ? query : place;
  return { point: null, query: text && text.length >= 3 ? text.slice(0, 200) : null };
}

async function resolve(input) {
  const parsed = z
    .object({ url: z.string().min(10).max(2000) })
    .strict()
    .safeParse(input);
  if (!parsed.success) throw new HttpError(400, 'Tautan Google Maps tidak valid.');
  let url = checkedUrl(parsed.data.url);
  const direct = extract(url);
  if (direct.point || (direct.query && !['maps.app.goo.gl', 'goo.gl'].includes(url.hostname))) return direct;
  for (let hop = 0; hop < 5; hop++) {
    let response;
    try {
      response = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(5000) });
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
      if (result.point || result.query) return result;
      continue;
    }
    break;
  }
  throw new HttpError(
    422,
    'Tautan ini belum memberikan titik atau nama tempat. Buka Maps dan salin tautan tempat yang dipilih, bukan tampilan peta.'
  );
}

module.exports = { resolve, checkedUrl, extract };
