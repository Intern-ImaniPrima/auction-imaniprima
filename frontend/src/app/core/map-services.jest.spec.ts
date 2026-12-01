import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { MapServices } from './map-services';

describe('MapServices configuration recovery', () => {
  const enabled = { provider: 'osm', browserKey: null, searchEnabled: true };
  const disabled = { ...enabled, searchEnabled: false };
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    TestBed.resetTestingModule();
  });

  function setup() {
    const fetchMock = jest.fn<typeof fetch>();
    globalThis.fetch = fetchMock;
    TestBed.configureTestingModule({});
    return { service: TestBed.inject(MapServices), fetchMock };
  }

  function response(data: typeof enabled) {
    return { ok: true, json: async () => ({ data }) } as Response;
  }

  it('accepts and caches enabled OSM configuration without a Google key', async () => {
    const { service, fetchMock } = setup();
    fetchMock.mockResolvedValue(response(enabled));
    expect(await service.load()).toEqual(enabled);
    expect(await service.load()).toEqual(enabled);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/meta/maps/config',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('retries disabled configuration on the next explicit load', async () => {
    const { service, fetchMock } = setup();
    fetchMock.mockResolvedValueOnce(response(disabled)).mockResolvedValueOnce(response(enabled));
    expect((await service.load()).searchEnabled).toBe(false);
    expect((await service.load()).searchEnabled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('recovers from a network failure without caching the offline fallback forever', async () => {
    const { service, fetchMock } = setup();
    fetchMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(response(enabled));
    expect((await service.load()).searchEnabled).toBe(false);
    expect(await service.load()).toEqual(enabled);
  });

  it('coalesces concurrent map configuration requests', async () => {
    const { service, fetchMock } = setup();
    let resolve!: (value: Response) => void;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((done) => {
          resolve = done;
        }),
    );
    const first = service.load();
    const second = service.load();
    expect(first).toBe(second);
    resolve(response(enabled));
    expect(await first).toEqual(enabled);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
