const multer = require('multer');

const env = require('../config/env');
const HttpError = require('../utils/http-error');

const ALLOWED_VERIFICATION_MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const ALLOWED_LISTING_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_FULFILLMENT_EVIDENCE_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp'
]);

const verificationDocumentUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.verificationMaxUploadSizeBytes,
    fieldSize: 16384,
    fields: 20,
    parts: 21,
    files: 1
  },
  fileFilter: (req, file, callback) => {
    if (!ALLOWED_VERIFICATION_MIME_TYPES.has(file.mimetype)) {
      return callback(new HttpError(400, 'Verification document must be a PDF, JPG, or PNG file'));
    }

    return callback(null, true);
  }
}).single('document');

const listingImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.listingMediaMaxUploadSizeBytes,
    fieldSize: 16384,
    fields: 20,
    parts: 21,
    files: 1
  },
  fileFilter: (req, file, callback) => {
    if (!ALLOWED_LISTING_IMAGE_MIME_TYPES.has(file.mimetype)) {
      return callback(new HttpError(400, 'Listing image must be a JPG, PNG, or WebP file'));
    }

    return callback(null, true);
  }
}).single('image');

const fulfillmentEvidenceUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.fulfillmentEvidenceMaxUploadSizeBytes,
    fieldSize: 16384,
    fields: 20,
    parts: 21,
    files: 1
  },
  fileFilter: (req, file, callback) => {
    if (!ALLOWED_FULFILLMENT_EVIDENCE_MIME_TYPES.has(file.mimetype)) {
      return callback(new HttpError(400, 'Fulfillment evidence must be a PDF, JPG, PNG, or WebP file'));
    }

    return callback(null, true);
  }
}).single('evidence');

function handleSingleFileUpload(upload, messages) {
  return (req, res, next) => {
    upload(req, res, (error) => {
      if (!error && req.file) {
        return next();
      }

      if (!error) {
        return next(new HttpError(400, messages.required));
      }

      if (error instanceof multer.MulterError) {
        if (error.code === 'LIMIT_FILE_SIZE') {
          return next(new HttpError(400, messages.tooLarge));
        }

        return next(new HttpError(400, error.message));
      }

      return next(error);
    });
  };
}

const uploadVerificationDocument = handleSingleFileUpload(verificationDocumentUpload, {
  required: 'Verification document file is required',
  tooLarge: 'Verification document exceeds the maximum file size'
});

const uploadListingImage = handleSingleFileUpload(listingImageUpload, {
  required: 'Listing image file is required',
  tooLarge: 'Listing image exceeds the maximum file size'
});

const uploadFulfillmentEvidence = handleSingleFileUpload(fulfillmentEvidenceUpload, {
  required: 'Fulfillment evidence file is required',
  tooLarge: 'Fulfillment evidence exceeds the maximum file size'
});

module.exports = {
  uploadFulfillmentEvidence,
  uploadListingImage,
  uploadVerificationDocument
};
