const { resolve } = require('../google-maps-link');
describe('Google Maps link boundary', () => {
  let fetchSpy;
  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch');
  });
  afterEach(() => jest.restoreAllMocks());
  it('follows only allowed HTTPS redirects to a selected point', async () => {
    fetchSpy.mockResolvedValue({
      status: 302,
      headers: new Headers({ location: 'https://www.google.com/maps/place/Monas/data=!3d-6.1754!4d106.8272' })
    });
    expect(await resolve({ url: 'https://maps.app.goo.gl/example' })).toEqual({
      point: { latitude: -6.1754, longitude: 106.8272 },
      query: null
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({ redirect: 'manual', method: 'HEAD' })
    );
  });
  it.each([
    'http://maps.app.goo.gl/x',
    'https://127.0.0.1/private',
    'https://maps.app.goo.gl.evil.example/x',
    'https://google.com/url?q=http://127.0.0.1'
  ])('rejects disallowed URL %s without network', async (url) => {
    await expect(resolve({ url })).rejects.toMatchObject({ statusCode: 400 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it('rejects a redirect to private hosts and does not fetch it', async () => {
    fetchSpy.mockResolvedValue({
      status: 302,
      headers: new Headers({ location: 'http://169.254.169.254/latest' })
    });
    await expect(resolve({ url: 'https://maps.app.goo.gl/x' })).rejects.toMatchObject({ statusCode: 400 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
  it('does not turn a camera centre into a selected point or scrape HTML', async () => {
    fetchSpy.mockResolvedValue({ status: 200, headers: new Headers() });
    await expect(resolve({ url: 'https://www.google.com/maps/@-6.2,106.8,12z' })).rejects.toMatchObject({
      statusCode: 422
    });
    expect(await resolve({ url: 'https://www.google.com/maps/place/Monumen+Nasional' })).toEqual({
      point: null,
      query: 'Monumen Nasional'
    });
  });

  it('extracts coordinates from /maps/place/Name/@lat,lng, q=loc:lat,lng, and share text', async () => {
    expect(
      await resolve({
        url: 'iFixied Bintaro\nhttps://www.google.com/maps/place/iFixied+Tangerang+Selatan+(Bintaro)/@-6.2738,106.7452,17z'
      })
    ).toEqual({
      point: { latitude: -6.2738, longitude: 106.7452 },
      query: null
    });
    expect(
      await resolve({
        url: 'https://maps.google.com/maps?q=loc:-6.2725,106.7422'
      })
    ).toEqual({
      point: { latitude: -6.2725, longitude: 106.7422 },
      query: null
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('falls back to GET redirect inspection when HEAD returns 405 without reading body', async () => {
    const cancel = jest.fn(async () => {});
    fetchSpy
      .mockResolvedValueOnce({ status: 405, headers: new Headers(), body: { cancel } })
      .mockResolvedValueOnce({
        status: 302,
        headers: new Headers({
          location: 'https://www.google.com/maps/place/Prosus+Inten/@-6.275,106.741,17z'
        }),
        body: { cancel }
      });

    expect(await resolve({ url: 'https://maps.app.goo.gl/blockedhead' })).toEqual({
      point: { latitude: -6.275, longitude: 106.741 },
      query: null
    });
    expect(fetchSpy).toHaveBeenNthCalledWith(
      1,
      expect.any(URL),
      expect.objectContaining({ method: 'HEAD', redirect: 'manual' })
    );
    expect(fetchSpy).toHaveBeenNthCalledWith(
      2,
      expect.any(URL),
      expect.objectContaining({ method: 'GET', redirect: 'manual' })
    );
  });

  it('resolves osm.org/go shortlinks through redirects to mlat/mlon coordinates', async () => {
    fetchSpy
      .mockResolvedValueOnce({
        status: 301,
        headers: new Headers({ location: 'https://www.openstreetmap.org/go/t25N2A--?m' })
      })
      .mockResolvedValueOnce({
        status: 302,
        headers: new Headers({
          location:
            'https://www.openstreetmap.org/?mlat=-3.702392578125&mlon=122.574462890625#map=9/-3.7024/122.5745'
        })
      });

    expect(await resolve({ url: 'https://osm.org/go/t25N2A--?m' })).toEqual({
      point: { latitude: -3.702392578125, longitude: 122.574462890625 },
      query: null
    });
  });
});
