import { describe, expect, it } from '@jest/globals';

import { areaDisplayName, areaFromLabel, listingArea, regionArea } from './listing-location';

describe('listing location', () => {
  it('places a listing at its stored regency, not its street address', () => {
    const area = listingArea({
      baseLocation: 'Senayan, Kebayoran Baru, Kota Administrasi Jakarta Selatan',
      metadata: {
        address: {
          provinceCode: '31',
          regencyCode: '31.74',
          districtCode: '31.74.07',
          villageCode: '31.74.07.1001',
          street: 'Jl. Asia Afrika No. 8',
        },
      },
    });

    expect(area).toEqual({ code: '31.74', name: 'Jakarta Selatan', lat: -6.2478, lon: 106.8076 });
  });

  it('falls back to the province when the regency code is unknown', () => {
    expect(
      listingArea({
        baseLocation: 'Wilayah baru',
        metadata: { address: { provinceCode: '32', regencyCode: '32.99' } },
      })?.code,
    ).toBe('32');
  });

  it('reads older free-text locations', () => {
    expect(areaFromLabel('Cakung, Jakarta Timur')?.code).toBe('31.75');
    expect(areaFromLabel('Cikarang, Kabupaten Bekasi')?.code).toBe('32.16');
    expect(areaFromLabel('Bekasi Timur, Kota Bekasi')?.code).toBe('32.75');
    expect(areaFromLabel('Tangerang, Banten')?.code).toBe('36.71');
    expect(areaFromLabel('Jakarta')?.code).toBe('31');
  });

  it('leaves listings without a recognisable area off the map', () => {
    expect(listingArea({ baseLocation: 'Gudang pusat', metadata: null })).toBeNull();
    expect(areaFromLabel('')).toBeNull();
    expect(regionArea('99.99')).toBeNull();
  });

  it('keeps Kota and Kabupaten apart in display names', () => {
    expect(areaDisplayName('Kota Administrasi Jakarta Pusat')).toBe('Jakarta Pusat');
    expect(areaDisplayName('Kabupaten Bekasi')).toBe('Kabupaten Bekasi');
  });
});
