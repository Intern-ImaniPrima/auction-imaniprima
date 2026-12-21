import { MapPoint } from './models';
import { parsePoint } from '../shared/location-picker/point-input';

const GOOGLE_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'www.google.com',
  'google.com',
  'maps.google.com',
  'www.google.co.id',
  'google.co.id',
]);
const OSM_HOSTS = new Set(['www.openstreetmap.org', 'openstreetmap.org', 'osm.org']);

function pair(text: string | null): MapPoint | null {
  if (!text) return null;
  const cleaned = text.replace(/\+/g, ' ').trim().replace(/^loc:/i, '').trim();
  const parts = cleaned.split(',');
  return parts.length === 2 ? parsePoint(parts[0], parts[1]) : null;
}

export function extractMapUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = /^https?:\/\//i.test(trimmed)
    ? trimmed.match(/^https?:\/\/\S+/i)
    : trimmed.match(/https:\/\/\S+/i);
  if (!match) return null;
  const raw = match[0].replace(/[.,;)>]+$/, '');
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (OSM_HOSTS.has(url.hostname)) {
      if (url.hostname === 'osm.org' && !url.pathname.startsWith('/go/')) return null;
      return url.href;
    }
    if (!GOOGLE_HOSTS.has(url.hostname)) return null;
    if (url.hostname === 'goo.gl' && !url.pathname.startsWith('/maps/')) return null;
    if (
      url.hostname !== 'maps.app.goo.gl' &&
      url.hostname !== 'maps.google.com' &&
      url.hostname !== 'goo.gl' &&
      !url.pathname.startsWith('/maps')
    ) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

export function isOsmShortLink(value: string): boolean {
  const candidate = extractMapUrl(value) || value.trim();
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
    return (
      url.pathname.startsWith('/go/') &&
      (url.hostname === 'osm.org' ||
        url.hostname === 'www.openstreetmap.org' ||
        url.hostname === 'openstreetmap.org')
    );
  } catch {
    return false;
  }
}

export function parseMapInput(value: string): MapPoint | null {
  const coordinate = pair(value);
  if (coordinate) return coordinate;
  const candidate = extractMapUrl(value) || value.trim();
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (['www.openstreetmap.org', 'openstreetmap.org'].includes(url.hostname)) {
      const lat = url.searchParams.get('mlat');
      const lon = url.searchParams.get('mlon');
      // OSM #map is a camera position; only marker coordinates identify a selected point.
      return lat !== null && lon !== null ? parsePoint(lat, lon) : null;
    }
    if (
      ![
        'www.google.com',
        'google.com',
        'maps.google.com',
        'www.google.co.id',
        'google.co.id',
      ].includes(url.hostname)
    ) {
      return null;
    }
    for (const key of ['query', 'q', 'll', 'center', 'destination']) {
      const paramPoint = pair(url.searchParams.get(key));
      if (paramPoint) return paramPoint;
    }
    const decodedPath = decodeURIComponent(url.pathname);
    const markerRegex = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/;
    const markerSource = [
      decodedPath,
      decodeURIComponent(url.search),
      decodeURIComponent(url.hash),
    ].find((part) => markerRegex.test(part));
    const marker = markerSource?.match(markerRegex);
    if (marker) return parsePoint(marker[1], marker[2]);
    const searchPoint = decodedPath
      .replace(/\+/g, ' ')
      .match(/\/maps\/search\/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
    if (searchPoint) return parsePoint(searchPoint[1], searchPoint[2]);
    // Extract @lat,lng only when tied to /maps/place/<PlaceName>/; bare /maps/@lat,lng is a camera centre.
    const placePoint = decodedPath.match(
      /\/maps\/place\/[^/]+\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,|\/|$)/,
    );
    return placePoint ? parsePoint(placePoint[1], placePoint[2]) : null;
  } catch {
    return null;
  }
}

export function osmSearchQuery(value: string): string | null {
  const candidate = extractMapUrl(value) || value.trim();
  try {
    const url = new URL(candidate);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !['www.openstreetmap.org', 'openstreetmap.org'].includes(url.hostname) ||
      url.pathname !== '/search'
    ) {
      return null;
    }
    const query = url.searchParams.get('query')?.trim();
    return query && query.length >= 3 && query.length <= 200 ? query : null;
  } catch {
    return null;
  }
}
