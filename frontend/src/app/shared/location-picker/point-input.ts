import { MapPoint } from '../../core/models';

export function parsePoint(latitude: string, longitude: string): MapPoint | null {
  if (!latitude.trim() || !longitude.trim()) return null;
  const lat = Number(latitude.replace(',', '.'));
  const lon = Number(longitude.replace(',', '.'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { latitude: Math.round(lat * 1e6) / 1e6, longitude: Math.round(lon * 1e6) / 1e6 };
}
