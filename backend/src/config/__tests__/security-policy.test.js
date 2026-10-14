const { createOriginPolicy, validateSecurityConfiguration } = require('../security-policy');

const config = {
  nodeEnv: 'production',
  deploymentProfile: 'local-uat',
  authLockTimeoutMs: 3000,
  trustProxyHops: 1,
  frontendBaseUrl: 'http://127.0.0.1:4402',
  jwtAccessSecret: 'a'.repeat(64),
  jwtRefreshSecret: 'b'.repeat(64),
  jwtIssuer: 'imani-marketplace',
  jwtAccessAudience: 'imani-marketplace-api',
  jwtRefreshAudience: 'imani-marketplace-refresh',
  authRateLimitWindowMs: 900000,
  authRateLimitMax: 30,
  mutationRateLimitWindowMs: 60000,
  mutationRateLimitMax: 120,
  rateLimitEnabled: true,
  authDeliveryPreviewEnabled: false,
  uploadScanProvider: 'disabled',
  passwordBreachProvider: 'local',
  passwordBreachTimeoutMs: 5000
};

describe('Security configuration', () => {
  it('permits loopback local UAT only', () => {
    expect(() => validateSecurityConfiguration(config)).not.toThrow();
    expect(() =>
      validateSecurityConfiguration({ ...config, frontendBaseUrl: 'https://localhost:4402' })
    ).not.toThrow();
  });
  it.each([
    { jwtAccessSecret: 'short' },
    { jwtAccessSecret: 'replace_with_long_random_access_secret' },
    { jwtIssuer: '' },
    { jwtRefreshAudience: config.jwtAccessAudience },
    { authRateLimitMax: 0 },
    { mutationRateLimitWindowMs: NaN },
    { jwtRefreshSecret: config.jwtAccessSecret },
    { rateLimitEnabled: false },
    { authDeliveryPreviewEnabled: true },
    { trustProxyHops: -1 },
    { trustProxyHops: 2 },
    { authLockTimeoutMs: 0 },
    { deploymentProfile: 'public' },
    { frontendBaseUrl: 'http://market.example' },
    { frontendBaseUrl: 'https://market.example' },
    { corsAllowedOrigins: 'https://market.example' },
    { uploadScanProvider: 'allow-everything' },
    { corsAllowedOrigins: '*' },
    { corsAllowedOrigins: 'https://market.example/path' },
    { corsAllowedOrigins: 'http://market.example' },
    { corsAllowedOrigins: 'https://user:password@market.example' }
  ])('rejects unsafe startup settings %j', (changes) => {
    expect(() => validateSecurityConfiguration({ ...config, ...changes })).toThrow();
  });
  it('allows exact origins and non-browser clients, not origin suffix tricks', () => {
    const policy = createOriginPolicy(config);
    expect(policy.isAllowed(undefined)).toBe(true);
    expect(policy.isAllowed(config.frontendBaseUrl)).toBe(true);
    for (const origin of ['null', 'https://attacker.test', 'http://127.0.0.1:4402.attacker.test']) {
      expect(policy.isAllowed(origin)).toBe(false);
      const callback = jest.fn();
      policy.corsOrigin(origin, callback);
      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
    }
  });
  it('supports an explicit multi-origin allowlist', () => {
    const policy = createOriginPolicy({
      ...config,
      corsAllowedOrigins: 'https://one.example,https://two.example'
    });
    expect(policy.isAllowed('https://two.example')).toBe(true);
    expect(policy.isAllowed(config.frontendBaseUrl)).toBe(false);
  });
  it('checks public HTTPS, mail/storage providers and an independent encryption key', () => {
    const publicConfig = {
      ...config,
      deploymentProfile: 'public',
      frontendBaseUrl: 'https://market.example',
      mailProvider: 'smtp',
      storageProvider: 's3',
      authEmailOutboxEncryptionSecret: 'c'.repeat(64),
      mfaAdminRequired: true,
      mfaEncryptionSecret: 'd'.repeat(64),
      s3Endpoint: 'https://storage.example',
      uploadScanProvider: 'clamav',
      passwordBreachProvider: 'hibp',
      uploadScanHost: 'antivirus',
      uploadScanPort: 3310,
      uploadScanTimeoutMs: 15000,
      uploadScanMaxConcurrent: 2,
      uploadScanMaxSizeBytes: 10485760,
      verificationMaxUploadSizeBytes: 5242880,
      fulfillmentEvidenceMaxUploadSizeBytes: 10485760,
      listingMediaMaxUploadSizeBytes: 5242880
    };
    expect(() => validateSecurityConfiguration(publicConfig)).not.toThrow();
    for (const changes of [
      { mfaAdminRequired: false },
      { mfaEncryptionSecret: config.jwtRefreshSecret },
      { mfaEncryptionSecret: 'short' },
      { mailProvider: 'preview' },
      { storageProvider: 'local' },
      { authEmailOutboxEncryptionSecret: config.jwtAccessSecret },
      { authEmailOutboxEncryptionSecret: 'replace_with_a_separate_long_random_outbox_secret' },
      { s3Endpoint: 'http://storage.example' },
      { uploadScanProvider: 'disabled' },
      { passwordBreachProvider: 'local' },
      { passwordBreachTimeoutMs: 0 },
      { uploadScanMaxConcurrent: 0 },
      { uploadScanTimeoutMs: 0 },
      { uploadScanMaxSizeBytes: 1 },
      { uploadScanPort: 65536 }
    ]) {
      expect(() => validateSecurityConfiguration({ ...publicConfig, ...changes })).toThrow();
    }
  });
});
