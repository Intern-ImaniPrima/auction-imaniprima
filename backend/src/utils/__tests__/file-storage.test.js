const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const sharp = require('sharp');

async function createImageBuffer({ width = 800, height = 600, format = 'png', orientation } = {}) {
  let image = sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 32, g: 122, b: 95 }
    }
  });

  if (format === 'jpeg') {
    image = image.jpeg({ quality: 90 });
  } else if (format === 'webp') {
    image = image.webp({ quality: 90 });
  } else {
    image = image.png();
  }

  if (orientation) {
    image = image.withMetadata({ orientation });
  }

  return image.toBuffer();
}

describe('file storage utility', () => {
  let uploadRoot;
  let fileStorage;

  beforeEach(async () => {
    jest.resetModules();
    uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'auction-verification-uploads-'));
    process.env.UPLOAD_ROOT = uploadRoot;
    process.env.LISTING_MEDIA_MIN_DIMENSION = '320';
    process.env.LISTING_MEDIA_MAX_DIMENSION = '1920';
    process.env.LISTING_MEDIA_THUMBNAIL_DIMENSION = '480';
    process.env.LISTING_MEDIA_WEBP_QUALITY = '82';
    process.env.LISTING_MEDIA_MAX_INPUT_PIXELS = '40000000';
    fileStorage = require('../file-storage');
  });

  afterEach(async () => {
    await fs.rm(uploadRoot, {
      recursive: true,
      force: true
    });
    delete process.env.UPLOAD_ROOT;
    delete process.env.LISTING_MEDIA_MIN_DIMENSION;
    delete process.env.LISTING_MEDIA_MAX_DIMENSION;
    delete process.env.LISTING_MEDIA_THUMBNAIL_DIMENSION;
    delete process.env.LISTING_MEDIA_WEBP_QUALITY;
    delete process.env.LISTING_MEDIA_MAX_INPUT_PIXELS;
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

  it('saves private fulfillment evidence under its own storage namespace', async () => {
    const savedEvidence = await fileStorage.saveFulfillmentEvidence({
      originalname: '../bukti-serah-terima.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-1.7\n%fulfillment evidence'),
      size: 30
    });

    const storedFile = fileStorage.resolveStoredFile(savedEvidence.storageUrl);
    const fileBuffer = await fs.readFile(storedFile.absolutePath);

    expect(savedEvidence.storageUrl).toMatch(/^storage:\/\/fulfillment-evidence\/.+\.pdf$/);
    expect(savedEvidence.originalName).toBe('bukti-serah-terima.pdf');
    expect(storedFile.absolutePath.startsWith(uploadRoot)).toBe(true);
    expect(fileBuffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('rejects fulfillment evidence whose signature does not match its MIME type', async () => {
    await expect(
      fileStorage.saveFulfillmentEvidence({
        originalname: 'fake.webp',
        mimetype: 'image/webp',
        buffer: Buffer.from('not a webp'),
        size: 10
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Fulfillment evidence content does not match the uploaded file type'
    });
  });

  it('normalizes a validated listing image and creates a smaller thumbnail', async () => {
    const sourceBuffer = await createImageBuffer();
    const savedImage = await fileStorage.saveListingImage({
      originalname: '../meeting-room.png',
      mimetype: 'image/png',
      buffer: sourceBuffer,
      size: sourceBuffer.length
    });

    const storedFile = fileStorage.resolveStoredFile(savedImage.storageUrl);
    const storedThumbnail = fileStorage.resolveStoredFile(savedImage.thumbnailStorageUrl);
    const [storedImageBuffer, storedThumbnailBuffer] = await Promise.all([
      fs.readFile(storedFile.absolutePath),
      fs.readFile(storedThumbnail.absolutePath)
    ]);
    const [imageMetadata, thumbnailMetadata] = await Promise.all([
      sharp(storedImageBuffer).metadata(),
      sharp(storedThumbnailBuffer).metadata()
    ]);

    expect(savedImage.storageUrl).toMatch(/^storage:\/\/listings\/.+\.webp$/);
    expect(savedImage.thumbnailStorageUrl).toMatch(/^storage:\/\/listings\/.+-thumb\.webp$/);
    expect(savedImage.originalName).toBe('meeting-room.png');
    expect(savedImage.sourceMimetype).toBe('image/png');
    expect(savedImage.sourceSize).toBe(sourceBuffer.length);
    expect(savedImage.mimetype).toBe('image/webp');
    expect(savedImage.width).toBe(800);
    expect(savedImage.height).toBe(600);
    expect(savedImage.size).toBeGreaterThan(0);
    expect(savedImage.thumbnailSize).toBeGreaterThan(0);
    expect(imageMetadata).toMatchObject({ format: 'webp', width: 800, height: 600 });
    expect(thumbnailMetadata).toMatchObject({ format: 'webp', width: 480, height: 360 });
    expect(fileStorage.toPublicUploadPath(savedImage.storageUrl)).toMatch(/^\/uploads\/listings\/.+\.webp$/);
    await expect(fs.access(storedFile.absolutePath)).resolves.toBeUndefined();
    await expect(fs.access(storedThumbnail.absolutePath)).resolves.toBeUndefined();
  });

  it('applies camera orientation, limits dimensions, and strips source metadata', async () => {
    const sourceBuffer = await createImageBuffer({
      width: 2400,
      height: 1600,
      format: 'jpeg',
      orientation: 6
    });
    const savedImage = await fileStorage.saveListingImage({
      originalname: 'portrait-camera.jpg',
      mimetype: 'image/jpeg',
      buffer: sourceBuffer,
      size: sourceBuffer.length
    });

    const storedFile = fileStorage.resolveStoredFile(savedImage.storageUrl);
    const storedThumbnail = fileStorage.resolveStoredFile(savedImage.thumbnailStorageUrl);
    const [storedImageBuffer, storedThumbnailBuffer] = await Promise.all([
      fs.readFile(storedFile.absolutePath),
      fs.readFile(storedThumbnail.absolutePath)
    ]);
    const [imageMetadata, thumbnailMetadata] = await Promise.all([
      sharp(storedImageBuffer).metadata(),
      sharp(storedThumbnailBuffer).metadata()
    ]);

    expect(savedImage).toMatchObject({
      sourceMimetype: 'image/jpeg',
      mimetype: 'image/webp',
      width: 1280,
      height: 1920
    });
    expect(imageMetadata).toMatchObject({ format: 'webp', width: 1280, height: 1920 });
    expect(imageMetadata.orientation).toBeUndefined();
    expect(imageMetadata.exif).toBeUndefined();
    expect(thumbnailMetadata).toMatchObject({ format: 'webp', width: 320, height: 480 });
  });

  it('rejects a listing image below the minimum dimensions', async () => {
    const sourceBuffer = await createImageBuffer({ width: 319, height: 640 });

    await expect(
      fileStorage.saveListingImage({
        originalname: 'too-small.png',
        mimetype: 'image/png',
        buffer: sourceBuffer,
        size: sourceBuffer.length
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Listing image dimensions must be at least 320 x 320 pixels'
    });
  });

  it('rejects a listing image whose signature does not match its MIME type', async () => {
    await expect(
      fileStorage.saveListingImage({
        originalname: 'fake.png',
        mimetype: 'image/png',
        buffer: Buffer.from('not a png'),
        size: 9
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Listing image content does not match the uploaded file type'
    });
  });

  it('rejects an undecodable image even when its file signature looks valid', async () => {
    await expect(
      fileStorage.saveListingImage({
        originalname: 'broken.png',
        mimetype: 'image/png',
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
        size: 9
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Listing image could not be decoded or exceeds processing limits'
    });
  });

  it('strips interior ASCII control characters from normalized filenames', () => {
    expect(fileStorage.normalizeOriginalName('bukti\tpengiriman\n\x00.pdf')).toBe('bukti pengiriman .pdf');
    expect(fileStorage.normalizeOriginalName('\t\r\n')).toBe('upload');
  });
});
