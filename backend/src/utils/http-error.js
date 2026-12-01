class HttpError extends Error {
  constructor(statusCode, message, errors = null) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.errors = errors;
    if (errors && typeof errors.code === 'string' && /^[A-Z][A-Z0-9_]{1,79}$/.test(errors.code)) {
      this.publicErrors = {
        code: errors.code,
        ...(['UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED'].includes(errors.verificationStatus)
          ? { verificationStatus: errors.verificationStatus }
          : {})
      };
    }
  }
}

module.exports = HttpError;
