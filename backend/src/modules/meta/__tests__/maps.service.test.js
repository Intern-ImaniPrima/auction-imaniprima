jest.mock('../../../config/env', () => ({
  mapsProvider: 'google',
  googleMapTilesBrowserKey: 'browser-test',
  googleMapsServerKey: 'server-test'
}));
jest.mock('../../regions/region.service', () => ({ listRegions: jest.fn() }));
const env = require('../../../config/env');
const HttpError = require('../../../utils/http-error');
const maps = require('../maps.service');
const regions = require('../../regions/region.service');
const osm = require('../osm-geocoding');
const photon = require('../photon-geocoding');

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

  it('normalizes Indonesian abbreviations and extracts house numbers cleanly', () => {
    expect(maps.normalizeIndonesianQuery('jl. kenanga no 32 - tangsel')).toEqual({
      normalized: 'Jalan kenanga No 32 Tangerang Selatan',
      withoutHouseNumber: 'Jalan kenanga Tangerang Selatan',
      houseNumber: 'No 32'
    });
    expect(maps.normalizeIndonesianQuery('iFixied (Bintaro)')).toEqual({
      normalized: 'iFixied Bintaro',
      withoutHouseNumber: null,
      houseNumber: null
    });
  });

  it('uses Photon primary search, strips house number on empty result, and preserves streetHint', async () => {
    env.mapsProvider = 'osm';
    const photonSpy = jest
      .spyOn(photon, 'search')
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'way-1',
          label: 'Jalan Kenanga',
          address: 'Jalan Kenanga, Pondok Karya, Tangerang Selatan',
          point: { latitude: -6.27, longitude: 106.73 }
        }
      ]);
    const osmSpy = jest.spyOn(osm, 'search');

    const results = await maps.search({
      query: 'jl. kenanga no 32',
      regionHint: 'Kota Tangerang Selatan, Banten',
      mode: 'autocomplete'
    });

    expect(photonSpy).toHaveBeenNthCalledWith(1, 'Jalan kenanga No 32 Tangerang Selatan Banten', undefined);
    expect(photonSpy).toHaveBeenNthCalledWith(2, 'Jalan kenanga Tangerang Selatan Banten', undefined);
    expect(osmSpy).not.toHaveBeenCalled();
    expect(results).toEqual([
      {
        id: 'way-1',
        label: 'Jalan Kenanga',
        address: 'Jalan Kenanga, Pondok Karya, Tangerang Selatan',
        point: { latitude: -6.27, longitude: 106.73 },
        streetHint: 'No 32'
      }
    ]);
  });

  it('falls back to Nominatim when Photon fails or finds nothing', async () => {
    env.mapsProvider = 'osm';
    jest.spyOn(photon, 'search').mockRejectedValue(new HttpError(503, 'Photon down'));
    const osmSpy = jest.spyOn(osm, 'search').mockResolvedValue([
      {
        place_id: 42,
        lat: -6.2725,
        lon: 106.7422,
        display_name: 'Bintaro Plaza, Tangerang Selatan',
        name: 'Bintaro Plaza'
      }
    ]);

    const results = await maps.search({ query: 'Bintaro Plaza' });
    expect(osmSpy).toHaveBeenCalledWith('Bintaro Plaza');
    expect(results[0]).toEqual({
      id: '42',
      label: 'Bintaro Plaza',
      address: 'Bintaro Plaza, Tangerang Selatan',
      point: { latitude: -6.2725, longitude: 106.7422 }
    });
  });

  it('throws 503 when both Photon and Nominatim fail', async () => {
    env.mapsProvider = 'osm';
    jest.spyOn(photon, 'search').mockRejectedValue(new HttpError(503, 'Disabled'));
    jest.spyOn(osm, 'search').mockRejectedValue(new HttpError(503, 'Disabled'));
    await expect(maps.search({ query: 'Bintaro Plaza' })).rejects.toMatchObject({ statusCode: 503 });
  });

  it('resolves admin.level8 villages and admin.level7 districts under Indonesian parents', async () => {
    env.mapsProvider = 'osm';
    const directory = {
      'provinces/': [{ code: '36', name: 'Banten' }],
      'regencies/36': [{ code: '36.74', name: 'Kota Tangerang Selatan' }],
      'districts/36.74': [{ code: '36.74.03', name: 'Pondok Aren' }],
      'villages/36.74.03': [{ code: '36.74.03.1005', name: 'Pondok Karya' }]
    };
    regions.listRegions.mockImplementation(async (level, parent) => directory[`${level}/${parent}`] || []);
    jest.spyOn(osm, 'reverse').mockResolvedValue({
      display_name: 'Pondok Karya, Pondok Aren, Tangerang Selatan',
      address: { country_code: 'id', road: 'Jalan Bintaro Utama 3A' },
      admin: {
        level4: 'Banten',
        level5: 'Kota Tangerang Selatan',
        level7: 'Pondok Aren',
        level8: 'Pondok Karya'
      }
    });

    const result = await maps.reverse({ latitude: '-6.2725', longitude: '106.7422' });
    expect(result.address).toEqual({
      province: 'Banten',
      provinceCode: '36',
      regency: 'Kota Tangerang Selatan',
      regencyCode: '36.74',
      district: 'Pondok Aren',
      districtCode: '36.74.03',
      village: 'Pondok Karya',
      villageCode: '36.74.03.1005',
      street: 'Jalan Bintaro Utama 3A'
    });
  });

  it.each([
    [
      'DI Yogyakarta',
      'Daerah Istimewa Yogyakarta',
      '34',
      'Kota Yogyakarta',
      '34.71',
      'Jetis',
      '34.71.02',
      'Gowongan',
      '34.71.02.1003'
    ],
    [
      'Kep. Bangka Belitung',
      'Kepulauan Bangka Belitung',
      '19',
      'Kota Pangkalpinang',
      '19.71',
      'Distrik Bukit Intan',
      '19.71.02',
      'Nagari Air Itam',
      '19.71.02.1001'
    ],
    [
      'West Java',
      'Jawa Barat',
      '32',
      'Kota Bandung',
      '32.73',
      'Coblong',
      '32.73.02',
      'Dago-Utara',
      '32.73.02.1001'
    ]
  ])(
    'matches province alias and regional prefix %s -> %s',
    async (osmProv, officialProv, provCode, regency, regCode, osmDist, distCode, osmVill, villCode) => {
      env.mapsProvider = 'osm';
      const directory = {
        'provinces/': [{ code: provCode, name: officialProv }],
        [`regencies/${provCode}`]: [{ code: regCode, name: regency }],
        [`districts/${regCode}`]: [{ code: distCode, name: osmDist.replace(/^(Distrik|Nagari)\s+/, '') }],
        [`villages/${distCode}`]: [
          { code: villCode, name: osmVill.replace(/^(Distrik|Nagari)\s+/, '').replace(/-/g, ' ') }
        ]
      };
      regions.listRegions.mockImplementation(async (level, parent) => directory[`${level}/${parent}`] || []);
      jest.spyOn(osm, 'reverse').mockResolvedValue({
        display_name: 'Lokasi Jasa',
        address: { country_code: 'id', road: 'Jalan Utama 1' },
        admin: { level4: osmProv, level5: regency, level6: osmDist, level8: osmVill }
      });

      const result = await maps.reverse({ latitude: '-7.78', longitude: '110.36' });
      expect(result.address).toMatchObject({
        provinceCode: provCode,
        regencyCode: regCode,
        districtCode: distCode,
        villageCode: villCode
      });
    }
  );

  it('uses non-administrative place.name fallback for street and ignores administrative names', async () => {
    env.mapsProvider = 'osm';
    jest.spyOn(osm, 'reverse').mockResolvedValueOnce({
      display_name: 'Bintaro Plaza, Cilandak Timur, Jakarta Selatan',
      name: 'Bintaro Plaza',
      address: {
        country_code: 'id',
        city: 'Daerah Khusus Ibukota Jakarta',
        city_district: 'Jakarta Selatan',
        suburb: 'Pasar Minggu',
        neighbourhood: 'Cilandak Timur'
      }
    });
    const poiResult = await maps.reverse({ latitude: '-6.27', longitude: '106.74' });
    expect(poiResult.address.street).toBe('Bintaro Plaza');

    jest.spyOn(osm, 'reverse').mockResolvedValueOnce({
      display_name: 'Cilandak Timur, Pasar Minggu, Jakarta Selatan',
      name: 'Cilandak Timur',
      address: {
        country_code: 'id',
        city: 'Daerah Khusus Ibukota Jakarta',
        city_district: 'Jakarta Selatan',
        suburb: 'Pasar Minggu',
        neighbourhood: 'Cilandak Timur'
      }
    });
    const villageNamedResult = await maps.reverse({ latitude: '-6.29', longitude: '106.82' });
    expect(villageNamedResult.address.street).toBe('');

    jest.spyOn(osm, 'reverse').mockResolvedValueOnce({
      display_name: 'RW 02, Cilandak Timur, Jakarta Selatan',
      name: 'RW 02',
      address: {
        country_code: 'id',
        city: 'Daerah Khusus Ibukota Jakarta',
        city_district: 'Jakarta Selatan',
        suburb: 'Pasar Minggu',
        neighbourhood: 'Cilandak Timur'
      }
    });
    const rwResult = await maps.reverse({ latitude: '-6.29', longitude: '106.82' });
    expect(rwResult.address.street).toBe('');
  });

  it('recovers missing district via unique village match under matched regency', async () => {
    env.mapsProvider = 'osm';
    const directory = {
      'provinces/': [{ code: '31', name: 'DKI Jakarta' }],
      'regencies/31': [{ code: '31.74', name: 'Kota Administrasi Jakarta Selatan' }],
      'districts/31.74': [
        { code: '31.74.03', name: 'Mampang Prapatan' },
        { code: '31.74.04', name: 'Pasar Minggu' }
      ],
      'villages/31.74.03': [{ code: '31.74.03.1001', name: 'Kuningan Barat' }],
      'villages/31.74.04': [{ code: '31.74.04.1001', name: 'Cilandak Timur' }]
    };
    regions.listRegions.mockImplementation(async (level, parent) => directory[`${level}/${parent}`] || []);
    jest.spyOn(osm, 'reverse').mockResolvedValue({
      display_name: 'Jalan Kenanga No 32, Cilandak Timur',
      address: {
        country_code: 'id',
        state: 'DKI Jakarta',
        city: 'Jakarta Selatan',
        village: 'Cilandak Timur',
        road: 'Jalan Kenanga',
        house_number: '32'
      }
    });

    const result = await maps.reverse({ latitude: '-6.29', longitude: '106.82' });
    expect(result.address).toEqual({
      province: 'DKI Jakarta',
      provinceCode: '31',
      regency: 'Kota Administrasi Jakarta Selatan',
      regencyCode: '31.74',
      district: 'Pasar Minggu',
      districtCode: '31.74.04',
      village: 'Cilandak Timur',
      villageCode: '31.74.04.1001',
      street: 'Jalan Kenanga 32'
    });
  });

  it('does not guess when a village name matches more than one district in the regency', async () => {
    env.mapsProvider = 'osm';
    const directory = {
      'provinces/': [{ code: '32', name: 'Jawa Barat' }],
      'regencies/32': [{ code: '32.01', name: 'Kabupaten Bogor' }],
      'districts/32.01': [
        { code: '32.01.01', name: 'Cibinong' },
        { code: '32.01.02', name: 'Gunung Putri' }
      ],
      'villages/32.01.01': [{ code: '32.01.01.2001', name: 'Sukamaju' }],
      'villages/32.01.02': [{ code: '32.01.02.2001', name: 'Sukamaju' }]
    };
    regions.listRegions.mockImplementation(async (level, parent) => directory[`${level}/${parent}`] || []);
    jest.spyOn(osm, 'reverse').mockResolvedValue({
      display_name: 'Sukamaju, Kabupaten Bogor',
      address: {
        country_code: 'id',
        state: 'Jawa Barat',
        county: 'Kabupaten Bogor',
        village: 'Sukamaju',
        road: 'Jalan Raya Bogor'
      }
    });

    const result = await maps.reverse({ latitude: '-6.48', longitude: '106.85' });
    expect(result.address).toEqual({
      province: 'Jawa Barat',
      provinceCode: '32',
      regency: 'Kabupaten Bogor',
      regencyCode: '32.01',
      street: 'Jalan Raya Bogor'
    });
  });

  it('disambiguates Kota Bekasi vs Kabupaten Bekasi using OSM address.city', async () => {
    env.mapsProvider = 'osm';
    const directory = {
      'provinces/': [{ code: '32', name: 'Jawa Barat' }],
      'regencies/32': [
        { code: '32.16', name: 'Kabupaten Bekasi' },
        { code: '32.75', name: 'Kota Bekasi' }
      ],
      'districts/32.75': [{ code: '32.75.04', name: 'Bekasi Selatan' }],
      'villages/32.75.04': [{ code: '32.75.04.1001', name: 'Margajaya' }]
    };
    regions.listRegions.mockImplementation(async (level, parent) => directory[`${level}/${parent}`] || []);
    jest.spyOn(osm, 'reverse').mockResolvedValue({
      display_name: 'Jalan Bulevar Ahmad Yani, Margajaya, Bekasi, Jawa Barat',
      address: {
        country_code: 'id',
        state: 'Jawa Barat',
        city: 'Bekasi',
        district: 'Bekasi Selatan',
        village: 'Margajaya',
        road: 'Jalan Bulevar Ahmad Yani'
      }
    });

    const result = await maps.reverse({ latitude: '-6.2259', longitude: '107.0005' });
    expect(result.address).toMatchObject({
      provinceCode: '32',
      regencyCode: '32.75',
      districtCode: '32.75.04',
      villageCode: '32.75.04.1001'
    });
  });

  it('matches Parigi Lama and space-variant villages strictly before Pondok Aren without matching Pondok Aren itself', async () => {
    env.mapsProvider = 'osm';
    const directory = {
      'provinces/': [{ code: '36', name: 'Banten' }],
      'regencies/36': [{ code: '36.74', name: 'Kota Tangerang Selatan' }],
      'districts/36.74': [{ code: '36.74.03', name: 'Pondok Aren' }],
      'villages/36.74.03': [
        { code: '36.74.03.1003', name: 'Pondok Aren' },
        { code: '36.74.03.1005', name: 'Pondok Karya' },
        { code: '36.74.03.1008', name: 'Parigi' },
        { code: '36.74.03.1011', name: 'Jurangmangu Barat' }
      ]
    };
    regions.listRegions.mockImplementation(async (level, parent) => directory[`${level}/${parent}`] || []);

    jest.spyOn(osm, 'reverse').mockResolvedValueOnce({
      display_name: 'Jalan Discovery Bintaro, Pulo, Parigi Lama, Pondok Aren, Tangerang Selatan, Banten',
      name: 'Jalan Discovery Bintaro',
      admin: { level6: 'Pondok Aren', level5: 'Tangerang Selatan', level4: 'Banten' },
      address: { country_code: 'id', state: 'Banten', city: 'Tangerang Selatan', district: 'Bintaro Jaya' }
    });
    const parigiResult = await maps.reverse({ latitude: '-6.2724', longitude: '106.6977' });
    expect(parigiResult.address).toMatchObject({
      districtCode: '36.74.03',
      villageCode: '36.74.03.1008',
      village: 'Parigi',
      street: 'Jalan Discovery Bintaro'
    });

    jest.spyOn(osm, 'reverse').mockResolvedValueOnce({
      display_name: 'Jurang Mangu Barat, Pondok Aren, Tangerang Selatan, Banten',
      admin: {
        level7: 'Jurang Mangu Barat',
        level6: 'Pondok Aren',
        level5: 'Tangerang Selatan',
        level4: 'Banten'
      },
      address: { country_code: 'id', road: 'Jalan Ceger Raya' }
    });
    const compactResult = await maps.reverse({ latitude: '-6.26', longitude: '106.72' });
    expect(compactResult.address).toMatchObject({
      villageCode: '36.74.03.1011',
      village: 'Jurangmangu Barat'
    });
  });

  it('enriches missing village via Photon reverse under verified Kecamatan without overriding street', async () => {
    env.mapsProvider = 'osm';
    const directory = {
      'provinces/': [{ code: '36', name: 'Banten' }],
      'regencies/36': [{ code: '36.74', name: 'Kota Tangerang Selatan' }],
      'districts/36.74': [{ code: '36.74.03', name: 'Pondok Aren' }],
      'villages/36.74.03': [
        { code: '36.74.03.1003', name: 'Pondok Aren' },
        { code: '36.74.03.1005', name: 'Pondok Karya' }
      ]
    };
    regions.listRegions.mockImplementation(async (level, parent) => directory[`${level}/${parent}`] || []);
    jest.spyOn(osm, 'reverse').mockResolvedValue({
      display_name:
        'Jalan Bintaro Utama 3A, Sektor 3A, Bonjol, Bintaro Jaya, Pondok Aren, Tangerang Selatan, Banten',
      name: 'Jalan Bintaro Utama 3A',
      admin: { level6: 'Pondok Aren', level5: 'Tangerang Selatan', level4: 'Banten' },
      address: {
        country_code: 'id',
        state: 'Banten',
        city: 'Tangerang Selatan',
        district: 'Bintaro Jaya',
        locality: 'Sektor 3A'
      }
    });
    jest.spyOn(photon, 'reverse').mockResolvedValue({
      name: 'Jalan Mandar XX',
      locality: 'Sektor 3A',
      district: 'Pondok Karya',
      city: 'Tangerang Selatan',
      state: 'Banten'
    });

    const result = await maps.reverse({ latitude: '-6.2692', longitude: '106.7373' });
    expect(result.address).toEqual({
      province: 'Banten',
      provinceCode: '36',
      regency: 'Kota Tangerang Selatan',
      regencyCode: '36.74',
      district: 'Pondok Aren',
      districtCode: '36.74.03',
      village: 'Pondok Karya',
      villageCode: '36.74.03.1005',
      street: 'Jalan Bintaro Utama 3A'
    });
  });
});
