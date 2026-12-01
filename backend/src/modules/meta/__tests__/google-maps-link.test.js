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
});
