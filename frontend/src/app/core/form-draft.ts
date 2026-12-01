import { RegionAddress, storedAddress } from './region-address';
import { MapPoint } from './models';

const MAX_AGE = 24 * 60 * 60 * 1000;

export function draftAddress(value: unknown): RegionAddress | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const address = value as Record<string, unknown>;
  if (
    !['provinceCode', 'regencyCode', 'districtCode', 'villageCode', 'street'].every(
      (key) => typeof address[key] === 'string' && (address[key] as string).length <= 1000,
    )
  )
    return null;
  return storedAddress({ address });
}

export function draftMapPoint(value: unknown): MapPoint | null {
  if (!value || typeof value !== 'object') return null;
  const point = value as Record<string, unknown>;
  const lat = point['latitude'];
  const lon = point['longitude'];
  return typeof lat === 'number' &&
    Number.isFinite(lat) &&
    Math.abs(lat) <= 90 &&
    typeof lon === 'number' &&
    Number.isFinite(lon) &&
    Math.abs(lon) <= 180
    ? { latitude: lat, longitude: lon }
    : null;
}

export function readFormDraft(key: string): Record<string, unknown> | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw || raw.length > 100000) return null;
    const saved = JSON.parse(raw);
    if (
      saved?.version === 1 &&
      saved.expiresAt > Date.now() &&
      saved.payload &&
      typeof saved.payload === 'object' &&
      !Array.isArray(saved.payload)
    )
      return saved.payload;
    sessionStorage.removeItem(key);
  } catch {
    /* Storage is optional. */
  }
  return null;
}

export function saveFormDraft(key: string, payload: Record<string, unknown>): void {
  try {
    sessionStorage.setItem(
      key,
      JSON.stringify({ version: 1, expiresAt: Date.now() + MAX_AGE, payload }),
    );
  } catch {
    /* A full/disabled store must not prevent saving on the server. */
  }
}

export function clearFormDraft(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* Storage is optional. */
  }
}

export function draftFormValues<T extends Record<string, unknown>>(
  defaults: T,
  value: unknown,
): Partial<T> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const source = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(defaults)
      .filter(([key, fallback]) => {
        const item = source[key];
        return (
          (fallback === null
            ? item === null || (typeof item === 'number' && Number.isFinite(item))
            : typeof item === typeof fallback &&
              (typeof item !== 'number' || Number.isFinite(item))) &&
          (typeof item !== 'string' || item.length <= 5000)
        );
      })
      .map(([key]) => [key, source[key]]),
  ) as Partial<T>;
}
