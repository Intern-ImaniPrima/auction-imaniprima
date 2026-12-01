jest.mock('../../../config/env', () => ({
  mapsProvider: 'google',
  googleMapTilesBrowserKey: 'browser-test',
  googleMapsServerKey: 'server-test'
}));
jest.mock('../../regions/region.service', () => ({ listRegions: jest.fn() }));
const env = require('../../../config/env');
const maps = require('../maps.service');
const regions = require('../../regions/region.service');
const osm = require('../osm-geocoding');

const components = [
  { long_name: 'Indonesia', short_name: 'ID', types: ['country'] },
  { long_name: 'Daerah Khusus Ibukota Jakarta', types: ['administrative_area_level_1'] },
  { long_name: 'Kota Jakarta Selatan', types: ['administrative_area_level_2'] },
  { long_name: 'Kecamatan Pasar Minggu', types: ['administrative_area_level_3'] },
  { long_name: 'Kelurahan Cilandak Timur', types: ['administrative_area_level_4'] }
];
describe('map provider boundary', () => {
  let fetchSpy;
  beforeEach(() => {
    env.mapsProvider = 'google';
    env.googleMapsServerKey = 'server-test';
    fetchSpy = jest.spyOn(global, 'fetch');
    const levels = {
      provinces: [{ code: '31', name: 'DKI Jakarta' }],
      regencies: [{ code: '31.74', name: 'Kota Administrasi Jakarta Selatan' }],
      districts: [{ code: '31.74.04', name: 'Pasar Minggu' }],
      villages: [{ code: '31.74.04.1001', name: 'Cilandak Timur' }]
    };
    regions.listRegions.mockImplementation(async (level) => levels[level]);
  });
  afterEach(() => jest.restoreAllMocks());
  it('only exposes a configured browser key, never the server key', () => {
    expect(maps.configuration()).toEqual({
      provider: 'google',
      browserKey: 'browser-test',
      searchEnabled: true
    });
    env.mapsProvider = 'osm';
    expect(maps.configuration()).toEqual({ provider: 'osm', browserKey: null, searchEnabled: false });
  });
  it.each([{ query: ['Jakarta'] }, { query: 'ab' }, { query: 'Jakarta', url: 'https://example.org' }])(
    'rejects malformed search before provider calls: %p',
    async (input) => {
      await expect(maps.search(input)).rejects.toMatchObject({ statusCode: 400 });
      expect(fetchSpy).not.toHaveBeenCalled();
    }
  );
  it.each([
    { latitude: '91', longitude: '106' },
    { latitude: '', longitude: '106' },
    { latitude: ['-6'], longitude: '106' }
  ])('rejects malformed coordinates: %p', async (input) => {
    await expect(maps.reverse(input)).rejects.toMatchObject({ statusCode: 400 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it('uses fixed Google endpoint, a small field mask and server-only key', async () => {
    fetchSpy.mockResolvedValue({
      ok: true,
      json: async () => ({
        places: [
          {
            id: 'p',
            displayName: { text: 'Gudang' },
            formattedAddress: 'Jakarta',
            location: { latitude: -6, longitude: 106 }
          }
        ]
      })
    });
    expect(await maps.search({ query: 'Gudang Jakarta' })).toEqual([
      { id: 'p', label: 'Gudang', address: 'Jakarta', point: { latitude: -6, longitude: 106 } }
    ]);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://places.googleapis.com/v1/places:searchText',
      expect.objectContaining({
        redirect: 'error',
        headers: expect.objectContaining({ 'X-Goog-Api-Key': 'server-test' })
      })
    );
  });
  it('maps Google administrative names through every verified parent', async () => {
    expect(await maps.matchAddress(components, 'Jalan A 12')).toEqual({
      province: 'DKI Jakarta',
      provinceCode: '31',
      regency: 'Kota Administrasi Jakarta Selatan',
      regencyCode: '31.74',
      district: 'Pasar Minggu',
      districtCode: '31.74.04',
      village: 'Cilandak Timur',
      villageCode: '31.74.04.1001',
      street: 'Jalan A 12'
    });
    expect(regions.listRegions.mock.calls.slice(-4)).toEqual([
      ['provinces', ''],
      ['regencies', '31'],
      ['districts', '31.74'],
      ['villages', '31.74.04']
    ]);
  });
  it('handles the flattened OSM hierarchy used in Jakarta without inventing region codes', async () => {
    env.mapsProvider = 'osm';
    jest.spyOn(osm, 'reverse').mockResolvedValue({
      display_name: 'Jalan A, Jakarta',
      address: {
        country_code: 'id',
        city: 'Daerah Khusus Ibukota Jakarta',
        city_district: 'Jakarta Selatan',
        suburb: 'Pasar Minggu',
        neighbourhood: 'Cilandak Timur',
        road: 'Jalan A',
        house_number: '12'
      }
    });
    const result = await maps.reverse({ latitude: '-6.2', longitude: '106.8' });
    expect(result.address).toMatchObject({
      provinceCode: '31',
      regencyCode: '31.74',
      districtCode: '31.74.04',
      villageCode: '31.74.04.1001',
      street: 'Jalan A 12'
    });
  });
  it('does not guess missing or ambiguous districts or foreign addresses', async () => {
    regions.listRegions.mockImplementation(async (level) =>
      level === 'provinces'
        ? [
            { code: '31', name: 'DKI Jakarta' },
            { code: '99', name: 'DKI Jakarta' }
          ]
        : []
    );
    expect(await maps.matchAddress(components, 'Jalan A')).toEqual({ street: 'Jalan A' });
    expect(await maps.matchAddress([{ short_name: 'SG', types: ['country'] }], 'Singapore')).toBeNull();
  });
  it.each([
    [
      'DKI Jakarta',
      'Kota Administrasi Jakarta Selatan',
      'Kebayoran Baru',
      'Senayan',
      '31',
      '31.74',
      '31.74.07',
      '31.74.07.1001'
    ],
    ['Jawa Barat', 'Kota Bandung', 'Coblong', 'Dago', '32', '32.73', '32.73.02', '32.73.02.1001'],
    ['Jawa Timur', 'Kabupaten Sidoarjo', 'Waru', 'Tambak Oso', '35', '35.15', '35.15.18', '35.15.18.2001']
  ])(
    'resolves GeocodeJSON under official parents for %s, not a hardcoded POI',
    async (province, regency, district, village, provinceCode, regencyCode, districtCode, villageCode) => {
      env.mapsProvider = 'osm';
      const directory = {
        'provinces/': [{ code: provinceCode, name: province }],
        [`regencies/${provinceCode}`]: [{ code: regencyCode, name: regency }],
        [`districts/${regencyCode}`]: [{ code: districtCode, name: district }],
        [`villages/${districtCode}`]: [{ code: villageCode, name: village }]
      };
      regions.listRegions.mockImplementation(async (level, parent) => directory[`${level}/${parent}`] || []);
      jest.spyOn(osm, 'reverse').mockResolvedValue({
        display_name: 'Business place',
        address: { country_code: 'id', road: 'Jalan Usaha 12', locality: 'RW 03' },
        admin: { level4: province, level5: regency, level6: district, level7: village }
      });
      const result = await maps.reverse({ latitude: '-6.2', longitude: '106.8' });
      expect(result.address).toEqual({
        province,
        regency,
        district,
        village,
        provinceCode,
        regencyCode,
        districtCode,
        villageCode,
        street: 'Jalan Usaha 12'
      });
    }
  );
  it('does not substitute a repeated administrative label for a missing street', async () => {
    env.mapsProvider = 'osm';
    jest.spyOn(osm, 'reverse').mockResolvedValue({
      display_name: 'RW 02, Gambir, Jakarta, Indonesia',
      address: {
        country_code: 'id',
        city: 'Daerah Khusus Ibukota Jakarta',
        city_district: 'Jakarta Selatan',
        suburb: 'Pasar Minggu',
        neighbourhood: 'Cilandak Timur'
      }
    });
    const result = await maps.reverse({ latitude: '-6.2', longitude: '106.8' });
    expect(result.address).toMatchObject({ provinceCode: '31', villageCode: '31.74.04.1001', street: '' });
  });
  it('handles zero results and does not leak provider errors or key', async () => {
    fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ status: 'ZERO_RESULTS' }) });
    expect(await maps.reverse({ latitude: '-6', longitude: '106' })).toEqual({
      point: { latitude: -6, longitude: 106 },
      address: null,
      label: null
    });
    fetchSpy.mockRejectedValueOnce(new Error('server-test provider error'));
    await expect(maps.reverse({ latitude: '-6', longitude: '106' })).rejects.toMatchObject({
      statusCode: 503,
      message: 'Google Maps belum dapat dihubungi. Coba lagi atau isi lokasi manual.'
    });
  });
  it('makes no paid request until configured', async () => {
    env.googleMapsServerKey = null;
    await expect(maps.search({ query: 'Jakarta' })).rejects.toMatchObject({ statusCode: 503 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
