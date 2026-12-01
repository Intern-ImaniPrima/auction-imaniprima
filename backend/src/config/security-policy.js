const HttpError = require('../utils/http-error');

function allowedOrigins(config) {
  const values = config.corsAllowedOrigins
    ? config.corsAllowedOrigins.split(',')
    : [new URL(config.frontendBaseUrl).origin];
  return new Set(
    values.map((value) => {
      const origin = value.trim();
      const url = new URL(origin);
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.origin !== origin
      ) {
        throw new Error('CORS_ALLOWED_ORIGINS must contain explicit HTTP(S) origins without paths');
      }
      return origin;
    })
  );
}

function createOriginPolicy(config) {
  const origins = allowedOrigins(config);
  const isAllowed = (origin) => origin === undefined || origins.has(origin);
  return {
    isAllowed,
    corsOrigin(origin, callback) {
      return isAllowed(origin)
        ? callback(null, true)
        : callback(new HttpError(403, 'Request origin is not allowed'));
    }
  };
}

function validateSecurityConfiguration(config) {
  allowedOrigins(config);
  if (
    !['local', 'hibp'].includes(config.passwordBreachProvider) ||
    !Number.isInteger(config.passwordBreachTimeoutMs) ||
    config.passwordBreachTimeoutMs < 100 ||
    config.passwordBreachTimeoutMs > 10000
  ) {
    throw new Error('Password breach screening configuration is invalid');
  }
  for (const name of ['jwtIssuer', 'jwtAccessAudience', 'jwtRefreshAudience']) {
    if (typeof config[name] !== 'string' || !config[name].trim()) {
      throw new Error('JWT issuer and audiences must be non-empty');
    }
  }
  if (config.jwtAccessAudience === config.jwtRefreshAudience) {
    throw new Error('Access and refresh JWT audiences must be distinct');
  }
  for (const name of [
    'authRateLimitWindowMs',
    'authRateLimitMax',
    'mutationRateLimitWindowMs',
    'mutationRateLimitMax'
  ]) {
    if (!Number.isSafeInteger(config[name]) || config[name] <= 0) {
      throw new Error('Rate limit windows and limits must be positive integers');
    }
  }
  if (
    !Number.isInteger(config.authLockTimeoutMs) ||
    config.authLockTimeoutMs < 1 ||
    config.authLockTimeoutMs > 10_000
  ) {
    throw new Error('AUTH_LOCK_TIMEOUT_MS must be an integer between 1 and 10000');
  }
  if (!Number.isInteger(config.trustProxyHops) || config.trustProxyHops < 0 || config.trustProxyHops > 1) {
    throw new Error('TRUST_PROXY_HOPS must be 0 or 1 for this deployment');
  }
  if (!['disabled', 'clamav'].includes(config.uploadScanProvider)) {
    throw new Error('UPLOAD_SCAN_PROVIDER must be disabled or clamav');
  }
  if (config.uploadScanProvider === 'clamav') {
    if (
      typeof config.uploadScanHost !== 'string' ||
      !config.uploadScanHost.trim() ||
      !Number.isInteger(config.uploadScanPort) ||
      config.uploadScanPort < 1 ||
      config.uploadScanPort > 65535 ||
      !Number.isInteger(config.uploadScanTimeoutMs) ||
      config.uploadScanTimeoutMs < 100 ||
      config.uploadScanTimeoutMs > 30000 ||
      !Number.isInteger(config.uploadScanMaxConcurrent) ||
      config.uploadScanMaxConcurrent < 1 ||
      config.uploadScanMaxConcurrent > 8 ||
      !Number.isSafeInteger(config.uploadScanMaxSizeBytes) ||
      config.uploadScanMaxSizeBytes < 1 ||
      config.uploadScanMaxSizeBytes > 50 * 1024 * 1024
    ) {
      throw new Error('Upload scanner configuration is invalid');
    }
    for (const size of [
      config.verificationMaxUploadSizeBytes,
      config.fulfillmentEvidenceMaxUploadSizeBytes,
      config.listingMediaMaxUploadSizeBytes
    ]) {
      if (!Number.isSafeInteger(size) || size < 1 || size > config.uploadScanMaxSizeBytes) {
        throw new Error('Upload limits must not exceed scanner capacity');
      }
    }
  }
  if (config.authDeliveryPreviewEnabled) {
    const frontend = new URL(config.frontendBaseUrl);
    const loopback = (url) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (!loopback(frontend) || [...allowedOrigins(config)].some((origin) => !loopback(new URL(origin)))) {
      throw new Error('Auth token previews must be disabled when non-loopback origins are configured');
    }
  }
  if (config.nodeEnv !== 'production') return;
  if (!['public', 'local-uat'].includes(config.deploymentProfile)) {
    throw new Error('Production DEPLOYMENT_PROFILE must be public or local-uat');
  }
  for (const name of ['jwtAccessSecret', 'jwtRefreshSecret']) {
    if (
      typeof config[name] !== 'string' ||
      Buffer.byteLength(config[name]) < 32 ||
      /change[_-]?me|replace[_ -]?with|placeholder|example|test[-_ ]?secret/i.test(config[name])
    ) {
      throw new Error('Production JWT secrets must be distinct, strong secrets of at least 32 bytes');
    }
  }
  if (config.jwtAccessSecret === config.jwtRefreshSecret) {
    throw new Error('Access and refresh JWT secrets must be different');
  }
  if (config.authDeliveryPreviewEnabled || !config.rateLimitEnabled) {
    throw new Error('Production must disable auth token previews and enable rate limiting');
  }
  const frontend = new URL(config.frontendBaseUrl);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(frontend.hostname);
  if (config.deploymentProfile === 'local-uat' && !local) {
    throw new Error('Local UAT frontend must be loopback-only');
  }
  if (
    frontend.username ||
    frontend.password ||
    (frontend.protocol !== 'https:' &&
      !(config.deploymentProfile === 'local-uat' && local && frontend.protocol === 'http:'))
  ) {
    throw new Error('Public production frontend must use HTTPS');
  }
  for (const origin of allowedOrigins(config)) {
    const url = new URL(origin);
    if (
      config.deploymentProfile === 'local-uat' &&
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    ) {
      throw new Error('Local UAT CORS origins must be loopback-only');
    }
    if (
      url.protocol !== 'https:' &&
      !(
        config.deploymentProfile === 'local-uat' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      )
    ) {
      throw new Error('Public production CORS origins must use HTTPS');
    }
  }
  if (config.deploymentProfile === 'public') {
    const mfaKey = config.mfaEncryptionSecret;
    if (
      config.mfaAdminRequired !== true ||
      typeof mfaKey !== 'string' ||
      Buffer.byteLength(mfaKey) < 32 ||
      /change[_-]?me|replace[_ -]?with|placeholder|example|test[-_ ]?secret/i.test(mfaKey) ||
      [config.jwtAccessSecret, config.jwtRefreshSecret, config.authEmailOutboxEncryptionSecret].includes(
        mfaKey
      )
    ) {
      throw new Error('Public production requires Admin MFA and a separate strong MFA encryption key');
    }
    if (config.passwordBreachProvider !== 'hibp') {
      throw new Error('Public production requires breached-password screening');
    }
    if (config.uploadScanProvider !== 'clamav') {
      throw new Error('Public production requires antivirus scanning for uploads');
    }
    if (config.mailProvider !== 'smtp' || config.storageProvider !== 's3') {
      throw new Error('Public production requires SMTP and S3 providers');
    }
    for (const endpoint of [config.s3Endpoint, config.s3PublicEndpoint].filter(Boolean)) {
      const url = new URL(endpoint);
      if (url.protocol !== 'https:' || url.username || url.password) {
        throw new Error('Public production storage endpoints must use HTTPS without embedded credentials');
      }
    }
    const key = config.authEmailOutboxEncryptionSecret;
    if (
      typeof key !== 'string' ||
      Buffer.byteLength(key) < 32 ||
      /change[_-]?me|replace[_ -]?with|placeholder|example|test[-_ ]?secret/i.test(key) ||
      [config.jwtAccessSecret, config.jwtRefreshSecret].includes(key)
    ) {
      throw new Error('Public production requires a separate strong auth email encryption key');
    }
  }
}

module.exports = { allowedOrigins, createOriginPolicy, validateSecurityConfiguration };
