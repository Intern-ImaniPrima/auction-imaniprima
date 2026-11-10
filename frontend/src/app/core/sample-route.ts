import { REGION_POINTS } from './region-points';

// Sample routes for simulated tracking. They are straight lines between plausible points near
// the listing so a demo unit moves somewhere believable; they are not road or sea navigation,
// and the Seller checks them on the map and draws their own when a line crosses water or land
// the unit cannot use.
export const CITY_ROUTE_RADIUS_KM = 3;
// Intercity routes join the listing's regency to the nearest regency centres of its province.
export const NEIGHBOUR_TOWN_MAX_KM = 200;

// The backend accepts 2-100 points and a route longer than 0 and at most 500 km.
export const MAX_ROUTE_KM = 500;
export const MAX_ROUTE_POINTS = 100;

const KM_PER_DEGREE = 111.32;

// A small zigzag through the centre of a town.
export function cityRoute(centre: { lon: number; lat: number }): [number, number][] {
  const radius = CITY_ROUTE_RADIUS_KM;
  const latStep = radius / KM_PER_DEGREE;
  const lonStep = radius / (KM_PER_DEGREE * Math.cos((centre.lat * Math.PI) / 180));
  // West to east through the centre, with a bend north and south on the way.
  const offsets: [number, number][] = [
    [-1, -0.2],
    [-0.45, 0.55],
    [0, 0],
    [0.5, -0.5],
    [1, 0.15],
  ];
  return offsets.map(([dx, dy]) => [
    round(centre.lon + dx * lonStep),
    round(centre.lat + dy * latStep),
  ]);
}

// From the listing's regency centre to the two nearest regency centres of the same province.
// Administrative centres sit on land, so the line runs town to town instead of across a bay.
// Returns null when no other town lies close enough.
export function townRoute(regionCode: string): [number, number][] | null {
  const home = REGION_POINTS[regionCode];
  if (!home) return null;
  const province = regionCode.slice(0, 2);
  const origin: [number, number] = [home[2], home[1]];
  const neighbours = Object.entries(REGION_POINTS)
    .filter(([code]) => code.length === 5 && code.startsWith(`${province}.`) && code !== regionCode)
    .map(([, [, lat, lon]]): [number, number] => [lon, lat])
    .map((point) => ({ point, km: routeLengthKm([origin, point]) }))
    .filter((town) => town.km > 0 && town.km <= NEIGHBOUR_TOWN_MAX_KM)
    .sort((left, right) => left.km - right.km)
    .slice(0, 2);
  if (neighbours.length === 0) return null;
  return [origin, ...neighbours.map((town) => town.point)];
}

// Great-circle length of a route in kilometres.
export function routeLengthKm(points: [number, number][]): number {
  let total = 0;
  for (let index = 1; index < points.length; index++) {
    total += haversineKm(points[index - 1], points[index]);
  }
  return total;
}

function haversineKm([lon1, lat1]: [number, number], [lon2, lat2]: [number, number]): number {
  const radians = Math.PI / 180;
  const dLat = (lat2 - lat1) * radians;
  const dLon = (lon2 - lon1) * radians;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * radians) * Math.cos(lat2 * radians) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

function round(value: number): number {
  return Math.round(value * 100000) / 100000;
}
