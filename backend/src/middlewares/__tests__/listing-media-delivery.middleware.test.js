const { createListingMediaDelivery } = require('../listing-media-delivery.middleware');

function response() {
  return {
    setHeader: jest.fn(),
    redirect: jest.fn(),
    sendFile: jest.fn()
  };
}

describe('Listing media delivery middleware', () => {
  it('redirects public listing media to a short-lived S3 URL', async () => {
    const storage = {
      toStorageUrl: jest.fn((key) => `storage://${key}`),
      createDownload: jest.fn().mockResolvedValue({
        mode: 'redirect',
        signedUrl: 'http://localhost:9000/bucket/listings/image.webp?signature=test'
      })
    };
    const middleware = createListingMediaDelivery({
      storage,
      config: { nodeEnv: 'test', s3PublicEndpoint: 'http://localhost:9000' }
    });
    const res = response();
    const next = jest.fn();

    await middleware({ params: ['image.webp'] }, res, next);

    expect(storage.createDownload).toHaveBeenCalledWith('storage://listings/image.webp', {
      disposition: 'inline'
    });
    expect(res.setHeader).toHaveBeenCalledWith('Cross-Origin-Resource-Policy', 'cross-origin');
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(res.redirect).toHaveBeenCalledWith(
      307,
      'http://localhost:9000/bucket/listings/image.webp?signature=test'
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('sends local media and forwards send failures', async () => {
    const expectedError = new Error('file missing');
    const storage = {
      toStorageUrl: jest.fn((key) => `storage://${key}`),
      createDownload: jest.fn().mockResolvedValue({
        mode: 'local',
        absolutePath: 'D:\\uploads\\listings\\image.webp'
      })
    };
    const middleware = createListingMediaDelivery({ storage });
    const res = response();
    res.sendFile.mockImplementation((absolutePath, callback) => callback(expectedError));
    const next = jest.fn();

    await middleware({ params: ['image.webp'] }, res, next);

    expect(res.sendFile).toHaveBeenCalledWith('D:\\uploads\\listings\\image.webp', expect.any(Function));
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'public, max-age=86400, immutable');
    expect(next).toHaveBeenCalledWith(expectedError);
  });
});
