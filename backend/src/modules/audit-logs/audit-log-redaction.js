function normalizeKey(key) {
  return key.replace(/[_-]/g, '').toLowerCase();
}

const SENSITIVE_KEYS = new Set(
  [
    'accessToken',
    'authorization',
    'confirmPassword',
    'currentPassword',
    'documentNumber',
    'newPassword',
    'oldPassword',
    'password',
    'passwordHash',
    'refreshToken',
    'token',
    'code',
    'mfaCode',
    'otp',
    'otpCode',
    'verificationCode',
    'recoveryCode',
    'recoveryCodes',
    'backupCode',
    'backupCodes',
    'totp',
    'totpCode',
    'secret',
    'mfaSecret',
    'totpSecret',
    'otpauthUri',
    'otpauthUrl'
  ].map(normalizeKey)
);

function sanitizeValue(value) {
  if (Array.isArray(value)) return value.map(sanitizeValue);
  if (!value || typeof value !== 'object') return value;

  // Define JSON keys as data, including __proto__, without invoking object setters.
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      SENSITIVE_KEYS.has(normalizeKey(key)) ? '[REDACTED]' : sanitizeValue(entry)
    ])
  );
}

module.exports = { sanitizeValue };
