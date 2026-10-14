jest.mock('../upload-scanner', () => ({ scan: jest.fn() }));
jest.mock('../storage/object-storage', () => ({ putObject: jest.fn() }));
const scanner = require('../upload-scanner');
const storage = require('../storage/object-storage');
const files = require('../file-storage');
const HttpError = require('../http-error');

describe('All upload namespaces scan before persistence', () => {
  beforeEach(() => jest.clearAllMocks());
  it.each(['saveVerificationDocument', 'saveFulfillmentEvidence', 'saveListingImage'])(
    '%s never persists bytes when scanning rejects or is unavailable',
    async (method) => {
      for (const statusCode of [400, 503]) {
        scanner.scan.mockRejectedValueOnce(new HttpError(statusCode, 'Rejected by scanner'));
        const buffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        await expect(
          files[method]({ originalname: 'test.png', mimetype: 'image/png', buffer, size: buffer.length })
        ).rejects.toMatchObject({ statusCode });
        expect(scanner.scan).toHaveBeenLastCalledWith(buffer);
        expect(storage.putObject).not.toHaveBeenCalled();
      }
    }
  );
});
