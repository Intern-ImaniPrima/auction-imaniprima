const crypto = require('crypto');
const path = require('path');
const sharp = require('sharp');

const env = require('../config/env');
const HttpError = require('./http-error');
const objectStorage = require('./storage/object-storage');
const uploadScanner = require('./upload-scanner');

const MIME_EXTENSION_MAP = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
};

function hasPdfSignature(buffer) {
  return buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
}

function hasJpegSignature(buffer) {
  return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
}

function hasPngSignature(buffer) {
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  return buffer.length >= pngSignature.length && buffer.subarray(0, pngSignature.length).equals(pngSignature);
}

function hasWebpSignature(buffer) {
  return (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

function validateVerificationFileSignature(file) {
  if (!file.buffer || file.buffer.length === 0) {
    throw new HttpError(400, 'Verification document file is empty');
  }

  const isValid =
    (file.mimetype === 'application/pdf' && hasPdfSignature(file.buffer)) ||
    (file.mimetype === 'image/jpeg' && hasJpegSignature(file.buffer)) ||
    (file.mimetype === 'image/png' && hasPngSignature(file.buffer));

  if (!isValid) {
    throw new HttpError(400, 'Verification document content does not match the uploaded file type');
  }
}

function validateListingImageSignature(file) {
  if (!file.buffer || file.buffer.length === 0) {
    throw new HttpError(400, 'Listing image file is empty');
  }

  const isValid =
    (file.mimetype === 'image/jpeg' && hasJpegSignature(file.buffer)) ||
    (file.mimetype === 'image/png' && hasPngSignature(file.buffer)) ||
    (file.mimetype === 'image/webp' && hasWebpSignature(file.buffer));

  if (!isValid) {
    throw new HttpError(400, 'Listing image content does not match the uploaded file type');
  }
}

function validateFulfillmentEvidenceSignature(file) {
  if (!file.buffer || file.buffer.length === 0) {
    throw new HttpError(400, 'Fulfillment evidence file is empty');
  }

  const isValid =
    (file.mimetype === 'application/pdf' && hasPdfSignature(file.buffer)) ||
    (file.mimetype === 'image/jpeg' && hasJpegSignature(file.buffer)) ||
    (file.mimetype === 'image/png' && hasPngSignature(file.buffer)) ||
    (file.mimetype === 'image/webp' && hasWebpSignature(file.buffer));

  if (!isValid) {
    throw new HttpError(400, 'Fulfillment evidence content does not match the uploaded file type');
  }
}

function stripControlChars(value) {
  return Array.from(String(value || ''))
    .map((ch) => {
      const code = ch.charCodeAt(0);
      return code < 32 || code === 127 ? ' ' : ch;
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeOriginalName(originalName) {
  const filename = stripControlChars(path.basename(originalName || 'upload')) || 'upload';
  return filename.slice(0, 255);
}

function resolveStoredFile(storedUrl) {
  const storedObject = objectStorage.resolveLocalObject(storedUrl);

  return {
    absolutePath: storedObject.absolutePath,
    relativePath: storedObject.key
  };
}

async function createStoredFileDownload(storedUrl, options = {}) {
  const download = await objectStorage.createDownload(storedUrl, options);

  return {
    ...download,
    downloadName: options.downloadName,
    mimeType: options.contentType || null
  };
}

async function saveVerificationDocument(file) {
  if (!file) {
    throw new HttpError(400, 'Verification document file is required');
  }

  const extension = MIME_EXTENSION_MAP[file.mimetype];

  if (!extension) {
    throw new HttpError(400, 'Verification document must be a PDF, JPG, or PNG file');
  }

  validateVerificationFileSignature(file);
  await uploadScanner.scan(file.buffer);

  const relativeDirectory = 'verifications';
  const filename = `${crypto.randomUUID()}${extension}`;
  const relativePath = `${relativeDirectory}/${filename}`;
  const storedObject = await objectStorage.putObject(relativePath, file.buffer, {
    contentType: file.mimetype,
    cacheControl: 'private, no-store'
  });

  return {
    filename,
    originalName: normalizeOriginalName(file.originalname),
    mimetype: file.mimetype,
    size: file.size,
    storageUrl: storedObject.storageUrl
  };
}

async function saveFulfillmentEvidence(file) {
  if (!file) {
    throw new HttpError(400, 'Fulfillment evidence file is required');
  }

  const extension = MIME_EXTENSION_MAP[file.mimetype];

  if (!extension) {
    throw new HttpError(400, 'Fulfillment evidence must be a PDF, JPG, PNG, or WebP file');
  }

  validateFulfillmentEvidenceSignature(file);
  await uploadScanner.scan(file.buffer);

  const filename = `${crypto.randomUUID()}${extension}`;
  const relativePath = `fulfillment-evidence/${filename}`;
  const storedObject = await objectStorage.putObject(relativePath, file.buffer, {
    contentType: file.mimetype,
    cacheControl: 'private, no-store'
  });

  return {
    filename,
    originalName: normalizeOriginalName(file.originalname),
    mimetype: file.mimetype,
    size: file.size,
    storageUrl: storedObject.storageUrl
  };
}

async function saveListingImage(file) {
  if (!file) {
    throw new HttpError(400, 'Listing image file is required');
  }

  const extension = MIME_EXTENSION_MAP[file.mimetype];

  if (!extension || file.mimetype === 'application/pdf') {
    throw new HttpError(400, 'Listing image must be a JPG, PNG, or WebP file');
  }

  validateListingImageSignature(file);
  await uploadScanner.scan(file.buffer);

  const config = listingImageProcessingConfig();
  const processed = await processListingImage(file, config);

  const relativeDirectory = 'listings';
  const fileId = crypto.randomUUID();
  const filename = `${fileId}.webp`;
  const thumbnailFilename = `${fileId}-thumb.webp`;
  const relativePath = `${relativeDirectory}/${filename}`;
  const thumbnailRelativePath = `${relativeDirectory}/${thumbnailFilename}`;
  const storageUrl = objectStorage.toStorageUrl(relativePath);
  const thumbnailStorageUrl = objectStorage.toStorageUrl(thumbnailRelativePath);

  try {
    await objectStorage.putObject(relativePath, processed.image.data, {
      contentType: 'image/webp',
      cacheControl: 'public, max-age=86400, immutable'
    });
    await objectStorage.putObject(thumbnailRelativePath, processed.thumbnail.data, {
      contentType: 'image/webp',
      cacheControl: 'public, max-age=86400, immutable'
    });
  } catch (error) {
    await Promise.allSettled([
      objectStorage.deleteObject(storageUrl),
      objectStorage.deleteObject(thumbnailStorageUrl)
    ]);
    throw error;
  }

  return {
    filename,
    thumbnailFilename,
    originalName: normalizeOriginalName(file.originalname),
    sourceMimetype: file.mimetype,
    sourceSize: file.buffer.length,
    mimetype: 'image/webp',
    size: processed.image.info.size,
    width: processed.image.info.width,
    height: processed.image.info.height,
    thumbnailSize: processed.thumbnail.info.size,
    storageUrl,
    thumbnailStorageUrl
  };
}

function listingImageProcessingConfig() {
  const config = {
    minDimension: env.listingMediaMinDimension,
    maxDimension: env.listingMediaMaxDimension,
    thumbnailDimension: env.listingMediaThumbnailDimension,
    quality: env.listingMediaWebpQuality,
    maxInputPixels: env.listingMediaMaxInputPixels
  };

  const valid =
    Number.isInteger(config.minDimension) &&
    config.minDimension >= 1 &&
    Number.isInteger(config.maxDimension) &&
    config.maxDimension >= config.minDimension &&
    config.maxDimension <= 8000 &&
    Number.isInteger(config.thumbnailDimension) &&
    config.thumbnailDimension >= 100 &&
    config.thumbnailDimension <= config.maxDimension &&
    Number.isInteger(config.quality) &&
    config.quality >= 40 &&
    config.quality <= 100 &&
    Number.isInteger(config.maxInputPixels) &&
    config.maxInputPixels >= 1_000_000 &&
    config.maxInputPixels <= 100_000_000;

  if (!valid) {
    throw new TypeError('Listing media processing configuration is invalid');
  }

  return config;
}

async function processListingImage(file, config) {
  const expectedFormats = {
    'image/jpeg': 'jpeg',
    'image/png': 'png',
    'image/webp': 'webp'
  };

  try {
    const pipeline = sharp(file.buffer, {
      animated: false,
      failOn: 'error',
      limitInputPixels: config.maxInputPixels
    });
    const metadata = await pipeline.metadata();

    if (metadata.format !== expectedFormats[file.mimetype]) {
      throw new HttpError(400, 'Listing image content does not match the uploaded file type');
    }

    if (!metadata.width || !metadata.height) {
      throw new HttpError(400, 'Listing image dimensions could not be read');
    }

    if (metadata.width < config.minDimension || metadata.height < config.minDimension) {
      throw new HttpError(
        400,
        `Listing image dimensions must be at least ${config.minDimension} x ${config.minDimension} pixels`
      );
    }

    if (metadata.pages && metadata.pages > 1) {
      throw new HttpError(400, 'Animated listing images are not supported');
    }

    const normalized = pipeline.rotate();
    const webpOptions = {
      quality: config.quality,
      effort: 4,
      smartSubsample: true
    };
    const image = await normalized
      .clone()
      .resize({
        width: config.maxDimension,
        height: config.maxDimension,
        fit: 'inside',
        withoutEnlargement: true
      })
      .webp(webpOptions)
      .toBuffer({ resolveWithObject: true });
    const thumbnail = await normalized
      .clone()
      .resize({
        width: config.thumbnailDimension,
        height: config.thumbnailDimension,
        fit: 'inside',
        withoutEnlargement: true
      })
      .webp({
        ...webpOptions,
        quality: Math.max(50, config.quality - 10)
      })
      .toBuffer({ resolveWithObject: true });

    return {
      image,
      thumbnail
    };
  } catch (error) {
    if (error instanceof HttpError) {
      throw error;
    }

    throw new HttpError(400, 'Listing image could not be decoded or exceeds processing limits');
  }
}

function toPublicUploadPath(storedUrl) {
  const relativePath = objectStorage.objectKeyFromUrl(storedUrl);

  if (!relativePath.startsWith('listings/')) {
    throw new HttpError(409, 'Stored file is not public listing media');
  }

  return `/uploads/${relativePath}`;
}

async function deleteStoredFile(storedUrl) {
  try {
    await objectStorage.deleteObject(storedUrl);
  } catch (error) {
    if (error.statusCode) {
      return;
    }

    throw error;
  }
}

module.exports = {
  createStoredFileDownload,
  deleteStoredFile,
  normalizeOriginalName,
  resolveStoredFile,
  saveFulfillmentEvidence,
  saveListingImage,
  stripControlChars,
  toPublicUploadPath,
  saveVerificationDocument
};
