const HttpError = require('../utils/http-error');

function formatValidationErrors(issues) {
  return issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message
  }));
}

function validateBody(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
      return next(new HttpError(400, 'Validation failed', formatValidationErrors(result.error.issues)));
    }

    req.body = result.data;
    return next();
  };
}

function validateQuery(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.query);

    if (!result.success) {
      return next(new HttpError(400, 'Validation failed', formatValidationErrors(result.error.issues)));
    }

    req.query = result.data;
    return next();
  };
}

function validateParams(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.params);

    if (!result.success) {
      return next(new HttpError(400, 'Validation failed', formatValidationErrors(result.error.issues)));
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
