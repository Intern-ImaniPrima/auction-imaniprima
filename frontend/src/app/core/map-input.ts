import { MapPoint } from './models';
import { parsePoint } from '../shared/location-picker/point-input';

export function parseMapInput(value: string): MapPoint | null {
  const pair = (text: string) => {
    const parts = text.trim().split(',');
    return parts.length === 2 ? parsePoint(parts[0], parts[1]) : null;
  };
  const coordinate = pair(value);
  if (coordinate) return coordinate;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (['www.openstreetmap.org', 'openstreetmap.org'].includes(url.hostname)) {
      const lat = url.searchParams.get('mlat');
      const lon = url.searchParams.get('mlon');
      // OSM #map is a camera position; only marker coordinates identify a selected point.
      return lat !== null && lon !== null ? parsePoint(lat, lon) : null;
    }
    if (
      url.protocol !== 'https:' ||
      ![
        'www.google.com',
        'google.com',
        'maps.google.com',
        'www.google.co.id',
        'google.co.id',
      ].includes(url.hostname)
    )
      return null;
    const query = url.searchParams.get('query') || url.searchParams.get('q');
    if (query && pair(query)) return pair(query);
    const marker = decodeURIComponent(url.pathname).match(
      /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    );
    // /@lat,lng is a camera centre, not necessarily the selected place; never infer from it.
    return marker ? parsePoint(marker[1], marker[2]) : null;
  } catch {
    return null;
  }
}

export function osmSearchQuery(value: string): string | null {
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !['www.openstreetmap.org', 'openstreetmap.org'].includes(url.hostname) ||
      url.pathname !== '/search'
    )
      return null;
    const query = url.searchParams.get('query')?.trim();
    return query && query.length >= 3 && query.length <= 200 ? query : null;
  } catch {
    return null;
  }
}
