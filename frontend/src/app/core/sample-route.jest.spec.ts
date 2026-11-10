import { describe, expect, it } from '@jest/globals';

import {
  MAX_ROUTE_KM,
  NEIGHBOUR_TOWN_MAX_KM,
  cityRoute,
  routeLengthKm,
  townRoute,
} from './sample-route';
import { REGION_POINTS } from './region-points';

describe('sample routes', () => {
  const samarinda = { lon: 117.15, lat: -0.5 };

  it('keeps a city route within a few kilometres of the town centre', () => {
    const route = cityRoute(samarinda);
    expect(route).toHaveLength(5);
    for (const [lon, lat] of route) {
      expect(Math.abs(lon - samarinda.lon)).toBeLessThan(0.03);
      expect(Math.abs(lat - samarinda.lat)).toBeLessThan(0.03);
    }
    expect(routeLengthKm(route)).toBeGreaterThan(5);
    expect(routeLengthKm(route)).toBeLessThan(15);
  });

  it('joins a regency to the nearest regency centres of the same province', () => {
    // Kota Singkawang, Kalimantan Barat.
    const route = townRoute('61.72');
    expect(route).not.toBeNull();
    expect(route![0]).toEqual([REGION_POINTS['61.72'][2], REGION_POINTS['61.72'][1]]);
    expect(route!.length).toBeGreaterThanOrEqual(2);
    for (const point of route!.slice(1)) {
      const code = Object.entries(REGION_POINTS).find(
        ([, [, lat, lon]]) => lon === point[0] && lat === point[1],
      )?.[0];
      expect(code?.startsWith('61.')).toBe(true);
      expect(routeLengthKm([route![0], point])).toBeLessThanOrEqual(NEIGHBOUR_TOWN_MAX_KM);
    }
    expect(routeLengthKm(route!)).toBeLessThan(MAX_ROUTE_KM);
  });

  it('offers no town route for an unknown region', () => {
    expect(townRoute('99.99')).toBeNull();
  });

  it('measures great-circle distance in kilometres', () => {
    // One degree of latitude is about 111 km.
    expect(
      routeLengthKm([
        [106.8, -6.2],
        [106.8, -5.2],
      ]),
    ).toBeCloseTo(111.2, 0);
    expect(routeLengthKm([[106.8, -6.2]])).toBe(0);
  });
});
