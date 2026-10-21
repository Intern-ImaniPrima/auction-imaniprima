import { describe, expect, it } from '@jest/globals';
import { transactionAddress } from './region-address';

describe('private transaction address', () => {
  it('includes the street and area while retaining compatibility with old snapshots', () => {
    expect(
      transactionAddress(
        {
          address: {
            provinceCode: '31',
            regencyCode: '3171',
            districtCode: '317101',
            villageCode: '31710101',
            street: 'Gedung Uji lantai 2',
            village: 'Kelurahan Uji',
            regency: 'Jakarta',
          },
        },
        'Jakarta',
      ),
    ).toBe('Gedung Uji lantai 2, Kelurahan Uji, Jakarta');
    expect(transactionAddress(null, 'Lokasi lama')).toBe('Lokasi lama');
    expect(transactionAddress({ address: 'invalid' })).toBe('Belum dicantumkan');
  });
});
