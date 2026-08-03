const fs = require('fs/promises');
const os = require('os');
const path = require('path');

describe('file storage utility', () => {
  let uploadRoot;
  let fileStorage;

  beforeEach(async () => {
    jest.resetModules();
    uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'auction-verification-uploads-'));
    process.env.UPLOAD_ROOT = uploadRoot;
    fileStorage = require('../file-storage');
  });

  afterEach(async () => {
    await fs.rm(uploadRoot, {
      recursive: true,
      force: true
    });
    delete process.env.UPLOAD_ROOT;
  });

  it('saves a valid PDF verification document locally', async () => {
    const savedDocument = await fileStorage.saveVerificationDocument({
      originalname: 'company-document.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%test'),
      size: 14
    });

    const storedFile = fileStorage.resolveStoredFile(savedDocument.storageUrl);
    const fileBuffer = await fs.readFile(storedFile.absolutePath);

    expect(savedDocument.storageUrl).toMatch(/^storage:\/\/verifications\/.+\.pdf$/);
    expect(savedDocument.originalName).toBe('company-document.pdf');
    expect(storedFile.absolutePath.startsWith(uploadRoot)).toBe(true);
    expect(fileBuffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('rejects a file whose content does not match its MIME type', async () => {
    await expect(
      fileStorage.saveVerificationDocument({
        originalname: 'fake.pdf',
        mimetype: 'application/pdf',
        buffer: Buffer.from('not a pdf'),
        size: 9
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Verification document content does not match the uploaded file type'
    });
  });

  it('deletes a stored verification document', async () => {
    const savedDocument = await fileStorage.saveVerificationDocument({
      originalname: 'image.png',
      mimetype: 'image/png',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
      size: 9
    });
    const storedFile = fileStorage.resolveStoredFile(savedDocument.storageUrl);

    await fileStorage.deleteStoredFile(savedDocument.storageUrl);

    await expect(fs.access(storedFile.absolutePath)).rejects.toMatchObject({
      code: 'ENOENT'
    });
  });
});
