jest.mock('../../../config/env', () => ({ nodeEnv: 'development', osmGeocodingEnabled: true }));
jest.mock('timers/promises', () => ({ setTimeout: jest.fn(async () => {}) }));
describe('OSM explicit-search policy', () => {
  let osm;
  let fetchSpy;
  beforeEach(() => {
    jest.resetModules();
    osm = require('../osm-geocoding');
    fetchSpy = jest.spyOn(global, 'fetch');
  });
  afterEach(() => jest.restoreAllMocks());
  const result = {
    place_id: 1,
    lat: '-6.1754',
    lon: '106.8272',
    display_name: 'Monumen Nasional, Jakarta',
    name: 'Monas'
  };
  it('uses identified explicit search and caches/deduplicates repeated requests', async () => {
    fetchSpy.mockResolvedValue({ ok: true, json: async () => [result] });
    const results = await Promise.all([osm.search('Monas Jakarta'), osm.search('Monas Jakarta')]);
    expect(results[0][0].lat).toBe(-6.1754);
    await osm.search('Monas Jakarta');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, options] = fetchSpy.mock.calls[0];
    expect(url.hostname).toBe('nominatim.openstreetmap.org');
    expect(url.searchParams.get('countrycodes')).toBe('id');
    expect(options.headers['User-Agent']).toContain('ImaniPrimaMarketplacePrototype');
  });
  it('serializes different queries with at least 1100ms start separation', async () => {
    fetchSpy.mockResolvedValue({ ok: true, json: async () => [result] });
    await osm.search('Monas');
    await osm.search('Gambir');
    const { setTimeout } = require('timers/promises');
    expect(setTimeout).toHaveBeenCalledWith(expect.any(Number));
    expect(setTimeout.mock.calls.at(-1)[0]).toBeGreaterThan(1000);
  });
  it('refuses public Nominatim in production even if flag was copied', async () => {
    require('../../../config/env').nodeEnv = 'production';
    await expect(osm.search('Monas')).rejects.toMatchObject({ statusCode: 503 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it('rejects invalid provider results with a recoverable error', async () => {
    fetchSpy.mockResolvedValue({ ok: true, json: async () => [{ ...result, lat: '91' }] });
    await expect(osm.search('Monas')).rejects.toMatchObject({ statusCode: 503 });
  });
  it('reads complete administrative levels from GeocodeJSON instead of flattened address tags', async () => {
    fetchSpy.mockResolvedValue({
      ok: true,
      json: async () => ({
        type: 'FeatureCollection',
        features: [
          {
            geometry: { type: 'Point', coordinates: [106.8093, -6.2268] },
            properties: {
              geocoding: {
                place_id: 10,
                label: 'SCBD, Senayan, Kebayoran Baru, Jakarta Selatan',
                country_code: 'id',
                city: 'Daerah Khusus Ibukota Jakarta',
                district: 'Kebayoran Baru',
                street: 'Sudirman Central Business District Northway',
                admin: {
                  level4: 'Daerah Khusus Ibukota Jakarta',
                  level5: 'Jakarta Selatan',
                  level6: 'Kebayoran Baru',
                  level7: 'Senayan',
                  level9: 'RW 03'
                }
              }
            }
          }
        ]
      })
    });
    const value = await osm.reverse({ latitude: -6.2266, longitude: 106.8096 });
    expect(value.admin).toMatchObject({ level6: 'Kebayoran Baru', level7: 'Senayan' });
    expect(value.address.road).toBe('Sudirman Central Business District Northway');
    expect(fetchSpy.mock.calls[0][0].searchParams.get('format')).toBe('geocodejson');
  });
  it('returns no suggestion for an empty reverse collection', async () => {
    fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ type: 'FeatureCollection', features: [] }) });
    expect(await osm.reverse({ latitude: -6, longitude: 106 })).toBeNull();
  });
  it('rejects malformed reverse geometry without using unvalidated names', async () => {
    fetchSpy.mockResolvedValue({
      ok: true,
      json: async () => ({
        type: 'FeatureCollection',
        features: [
          {
            geometry: { type: 'Point', coordinates: [999, 999] },
            properties: { geocoding: { place_id: 1, label: 'Invalid' } }
          }
        ]
      })
    });
    await expect(osm.reverse({ latitude: -6, longitude: 106 })).rejects.toMatchObject({ statusCode: 503 });
  });
});
