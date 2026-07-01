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

module.exports = {
  validateBody
};
