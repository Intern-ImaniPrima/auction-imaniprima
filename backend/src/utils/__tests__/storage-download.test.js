const { sendStorageDownload } = require('../storage-download');

describe('Storage download response', () => {
  function response() {
    return {
      setHeader: jest.fn(),
      redirect: jest.fn(),
      type: jest.fn(),
      download: jest.fn()
    };
  }

  it('redirects an authorized S3 download without caching the signed URL', () => {
    const res = response();

    sendStorageDownload(
      res,
      {
        mode: 'redirect',
        signedUrl: 'http://localhost:9000/bucket/proof.pdf?signature=test'
      },
      { nodeEnv: 'test', s3PublicEndpoint: 'http://localhost:9000' }
    );

    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(res.redirect).toHaveBeenCalledWith(302, 'http://localhost:9000/bucket/proof.pdf?signature=test');
    expect(res.download).not.toHaveBeenCalled();
  });

  it('serves a local file using its safe download name and MIME type', () => {
    const res = response();

    sendStorageDownload(res, {
      mode: 'local',
      absolutePath: 'D:\\uploads\\proof.pdf',
      downloadName: 'proof.pdf',
      mimeType: 'application/pdf'
    });

    expect(res.type).toHaveBeenCalledWith('application/pdf');
    expect(res.download).toHaveBeenCalledWith('D:\\uploads\\proof.pdf', 'proof.pdf');
  });

  it('rejects an unknown descriptor mode', () => {
    expect(() => sendStorageDownload(response(), { mode: 'unknown' })).toThrow(
      'Storage download descriptor is invalid'
    );
  });
});
