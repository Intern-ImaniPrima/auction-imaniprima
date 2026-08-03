const {
  decryptToken,
  encryptToken,
  getEncryptionConfigurationStatus
} = require('../auth-email-outbox-crypto');

const SECRET = 'unit-test-auth-email-outbox-secret';
const TOKEN = 'a'.repeat(64);

describe('Auth email outbox encryption', () => {
  it('encrypts the same token with unique authenticated envelopes', () => {
    const firstEnvelope = encryptToken(TOKEN, SECRET);
    const secondEnvelope = encryptToken(TOKEN, SECRET);

    expect(firstEnvelope).not.toBe(secondEnvelope);
    expect(firstEnvelope).not.toContain(TOKEN);
    expect(firstEnvelope).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(decryptToken(firstEnvelope, SECRET)).toBe(TOKEN);
    expect(decryptToken(secondEnvelope, SECRET)).toBe(TOKEN);
  });

  it('rejects tampered ciphertext and a different secret', () => {
    const envelope = encryptToken(TOKEN, SECRET);
    const parts = envelope.split('.');
    parts[3] = `${parts[3][0] === 'A' ? 'B' : 'A'}${parts[3].slice(1)}`;

    expect(() => decryptToken(parts.join('.'), SECRET)).toThrow(
      'Encrypted auth email token cannot be decrypted'
    );
    expect(() => decryptToken(envelope, 'another-valid-secret-value')).toThrow(
      'Encrypted auth email token cannot be decrypted'
    );
  });

  it('reports encryption readiness without exposing secret material', () => {
    expect(getEncryptionConfigurationStatus(SECRET)).toEqual({
      status: 'ok',
      algorithm: 'aes-256-gcm',
      keyVersion: 1
    });
    expect(getEncryptionConfigurationStatus('too-short')).toEqual({
      status: 'error',
      reason: 'invalid_or_missing_secret',
      keyVersion: 1
    });
  });
});
