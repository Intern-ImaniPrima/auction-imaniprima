const multer = require('multer');

const env = require('../config/env');
const HttpError = require('../utils/http-error');

const ALLOWED_VERIFICATION_MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);

const verificationDocumentUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.verificationMaxUploadSizeBytes,
    files: 1
  },
  fileFilter: (req, file, callback) => {
    if (!ALLOWED_VERIFICATION_MIME_TYPES.has(file.mimetype)) {
      return callback(new HttpError(400, 'Verification document must be a PDF, JPG, or PNG file'));
    }

    return callback(null, true);
  }
}).single('document');

function uploadVerificationDocument(req, res, next) {
  verificationDocumentUpload(req, res, (error) => {
    if (!error && req.file) {
      return next();
    }

    if (!error) {
      return next(new HttpError(400, 'Verification document file is required'));
    }

    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        return next(new HttpError(400, 'Verification document exceeds the maximum file size'));
      }

      return next(new HttpError(400, error.message));
    }

    return next(error);
  });
}

module.exports = {
  uploadVerificationDocument
};
