jest.mock('../../../config/env', () => ({ nodeEnv: 'development', osmGeocodingEnabled: true }));
jest.mock('timers/promises', () => ({ setTimeout: jest.fn(async () => {}) }));

describe('Photon OSM autocomplete geocoder', () => {
  let photon;
  let fetchSpy;

  beforeEach(() => {
    jest.resetModules();
    photon = require('../photon-geocoding');
    fetchSpy = jest.spyOn(global, 'fetch');
  });

  afterEach(() => jest.restoreAllMocks());

  const featureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [106.7422896, -6.2725017] },
        properties: {
          osm_type: 'N',
          osm_id: 4148507697,
          name: 'Bintaro Plaza',
          street: 'Jalan Bintaro Utama, Sektor 3A',
          district: 'Pondok Aren',
          city: 'Tangerang Selatan',
          state: 'Banten',
          country: 'Indonesia'
        }
      }
    ]
  };

  it('uses Indonesia bbox, explicit User-Agent, and caches/deduplicates identical queries', async () => {
    fetchSpy.mockResolvedValue({ ok: true, json: async () => featureCollection });

    const [first, second] = await Promise.all([
      photon.search('Bintaro Plaza'),
      photon.search('Bintaro Plaza')
    ]);
    await photon.search('Bintaro Plaza');

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(first[0]).toEqual({
      id: 'N-4148507697',
      label: 'Bintaro Plaza',
      address:
        'Bintaro Plaza, Jalan Bintaro Utama, Sektor 3A, Pondok Aren, Tangerang Selatan, Banten, Indonesia',
      point: { latitude: -6.2725017, longitude: 106.7422896 }
    });
    expect(second).toEqual(first);

    const [url, options] = fetchSpy.mock.calls[0];
    expect(url.hostname).toBe('photon.komoot.io');
    expect(url.pathname).toBe('/api');
    expect(url.searchParams.get('bbox')).toBe('95.0,-11.0,141.0,6.2');
    expect(options.redirect).toBe('error');
    expect(options.headers['User-Agent']).toContain('ImaniPrimaMarketplacePrototype');
  });

  it('passes optional lat/lon bias coordinates when supplied', async () => {
    fetchSpy.mockResolvedValue({ ok: true, json: async () => featureCollection });
    await photon.search('Jalan Kenanga', { latitude: -6.28, longitude: 106.73 });
    const [url] = fetchSpy.mock.calls[0];
    expect(url.searchParams.get('lat')).toBe('-6.28');
    expect(url.searchParams.get('lon')).toBe('106.73');
  });

  it('refuses public Photon in production even when OSM geocoding flag is enabled', async () => {
    require('../../../config/env').nodeEnv = 'production';
    await expect(photon.search('Bintaro Plaza')).rejects.toMatchObject({ statusCode: 503 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects invalid GeoJSON coordinates with a recoverable 503 error', async () => {
    fetchSpy.mockResolvedValue({
      ok: true,
      json: async () => ({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [999, 91] },
            properties: { name: 'Invalid' }
          }
        ]
      })
    });
    await expect(photon.search('Invalid Point')).rejects.toMatchObject({ statusCode: 503 });
  });

  it('reverses coordinates with 5-decimal caching and returns null on error or production', async () => {
    fetchSpy.mockResolvedValue({
      ok: true,
      json: async () => featureCollection
    });

    const first = await photon.reverse({ latitude: -6.2725017, longitude: 106.7422896 });
    const second = await photon.reverse({ latitude: -6.2725021, longitude: 106.7422901 });
    expect(first).toMatchObject({ name: 'Bintaro Plaza', district: 'Pondok Aren' });
    expect(second).toEqual(first);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    fetchSpy.mockRejectedValueOnce(new Error('network error'));
    expect(await photon.reverse({ latitude: -6.3, longitude: 106.7 })).toBeNull();

    require('../../../config/env').nodeEnv = 'production';
    expect(await photon.reverse({ latitude: -6.4, longitude: 106.8 })).toBeNull();
  });
});
