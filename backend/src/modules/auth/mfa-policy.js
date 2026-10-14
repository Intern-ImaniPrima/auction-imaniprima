const env = require('../../config/env');
const HttpError = require('../../utils/http-error');

function requiresMfaEnrollment(user, config = env) {
  return Boolean(
    config.mfaAdminRequired &&
    user.roles?.some((entry) => (entry.role?.name || entry) === 'ADMIN') &&
    !user.mfa?.enabledAt
  );
}

function assertSessionMfa(session, { allowEnrollment = false } = {}) {
  if (session.user.mfa?.enabledAt) {
    if (!session.mfaVerifiedAt || session.mfaVerifiedAt < session.user.mfa.enabledAt) {
      throw new HttpError(401, 'Sign in again with your second authentication factor');
    }
  } else if (!allowEnrollment && requiresMfaEnrollment(session.user)) {
    throw new HttpError(403, 'Activate multi-factor authentication before accessing this resource', {
      code: 'MFA_ENROLLMENT_REQUIRED'
    });
  }
}

module.exports = { assertSessionMfa, requiresMfaEnrollment };
