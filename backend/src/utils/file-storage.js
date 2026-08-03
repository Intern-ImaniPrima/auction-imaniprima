const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');

const env = require('../config/env');
const HttpError = require('./http-error');

const STORAGE_PREFIX = 'storage://';

const MIME_EXTENSION_MAP = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png'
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

function normalizeStoredPath(storedUrl) {
  if (!storedUrl || !storedUrl.startsWith(STORAGE_PREFIX)) {
    throw new HttpError(409, 'Verification document is not stored locally');
  }

  const relativePath = storedUrl.slice(STORAGE_PREFIX.length).replaceAll('\\', '/');

  if (!relativePath || relativePath.includes('..') || path.isAbsolute(relativePath)) {
    throw new HttpError(400, 'Stored document path is invalid');
  }

  return relativePath;
}

function resolveStoredFile(storedUrl) {
  const relativePath = normalizeStoredPath(storedUrl);
  const absolutePath = path.resolve(env.uploadRoot, relativePath);
  const uploadRoot = path.resolve(env.uploadRoot);

  if (absolutePath !== uploadRoot && !absolutePath.startsWith(`${uploadRoot}${path.sep}`)) {
    throw new HttpError(400, 'Stored document path is invalid');
  }

  return {
    absolutePath,
    relativePath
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

  const relativeDirectory = 'verifications';
  const filename = `${crypto.randomUUID()}${extension}`;
  const relativePath = `${relativeDirectory}/${filename}`;
  const absoluteDirectory = path.resolve(env.uploadRoot, relativeDirectory);
  const absolutePath = path.resolve(env.uploadRoot, relativePath);

  await fs.mkdir(absoluteDirectory, { recursive: true });
  await fs.writeFile(absolutePath, file.buffer);

  return {
    filename,
    originalName: file.originalname,
    mimetype: file.mimetype,
    size: file.size,
    storageUrl: `${STORAGE_PREFIX}${relativePath}`
  };
}

async function deleteStoredFile(storedUrl) {
  try {
    const { absolutePath } = resolveStoredFile(storedUrl);
    await fs.unlink(absolutePath);
  } catch (error) {
    if (error.code === 'ENOENT' || error.statusCode) {
      return;
    }

    throw error;
  }
}

module.exports = {
  deleteStoredFile,
  resolveStoredFile,
  saveVerificationDocument
};
