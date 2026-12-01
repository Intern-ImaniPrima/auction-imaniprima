const HttpError = require('../utils/http-error');
const publicErrorMessage = require('../utils/public-error-message');

function validationMessage(issue) {
  if (issue.code === 'custom') return publicErrorMessage(issue.message, 400);
  if (issue.code === 'invalid_type') return 'Lengkapi isian ini dengan jenis data yang sesuai.';
  if (issue.code === 'too_small')
    return issue.origin === 'string'
      ? `Isi minimal ${issue.minimum} karakter.`
      : `Nilai minimal ${issue.minimum}.`;
  if (issue.code === 'too_big')
    return issue.origin === 'string'
      ? `Isi maksimal ${issue.maximum} karakter.`
      : `Nilai maksimal ${issue.maximum}.`;
  if (issue.code === 'invalid_value') return 'Pilih salah satu nilai yang tersedia.';
  if (issue.code === 'invalid_format')
    return issue.format === 'email'
      ? 'Masukkan alamat email yang valid.'
      : 'Gunakan format yang sesuai untuk isian ini.';
  return 'Periksa kembali isian ini.';
}

function formatValidationErrors(issues) {
  return issues.map((issue) => ({
    path: issue.path.join('.'),
    message: validationMessage(issue)
  }));
}

function validationError(issues) {
  const details = formatValidationErrors(issues);
  const error = new HttpError(400, 'Periksa kembali isian Anda.', details);
  error.publicErrors = details;
  return error;
}

function validateBody(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
      return next(validationError(result.error.issues));
    }

    req.body = result.data;
    return next();
  };
}

function validateQuery(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.query);

    if (!result.success) {
      return next(validationError(result.error.issues));
    }

    req.query = result.data;
    return next();
  };
}

function validateParams(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.params);

    if (!result.success) {
      return next(validationError(result.error.issues));
    }

    req.params = result.data;
    return next();
  };
}

module.exports = {
  validateBody,
  validateParams,
  validateQuery
};
