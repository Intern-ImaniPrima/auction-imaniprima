process.env.JWT_REFRESH_SECRET = 'unit-only-mfa-local-secret-not-for-deployment';
jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
  userPasswordThrottle: { findUnique: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn() },
  user: { findUnique: jest.fn() },
  userMfa: { update: jest.fn(), upsert: jest.fn(), delete: jest.fn() },
  refreshToken: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
  auditLog: { create: jest.fn() }
}));
jest.mock('bcrypt', () => ({ compare: jest.fn() }));
jest.mock('../../../realtime/socket', () => ({ disconnectUser: jest.fn() }));
const OTPAuth = require('otpauth');
const bcrypt = require('bcrypt');
const prisma = require('../../../config/prisma');
const env = require('../../../config/env');
const mfa = require('../mfa.service');
const { encryptSecret, decryptSecret, generateRecoveryCodes } = require('../mfa-crypto');
const { assertSessionMfa } = require('../mfa-policy');
const { serializeUser } = require('../auth.serializer');

const userId = '11111111-1111-4111-8111-111111111111';
const sessionId = '22222222-2222-4222-8222-222222222222';
const password = 'unit-only testing passphrase';
let user;
let session;
const totp = () =>
  new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(decryptSecret(user.mfa.secretEncrypted, userId)) });

describe('MFA enrollment, verification and recovery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.userPasswordThrottle.findUnique.mockResolvedValue(null);
    env.mfaAdminRequired = false;
    env.mfaEncryptionSecret = 'unit-only-mfa-local-secret-not-for-deployment';
    const secret = new OTPAuth.Secret({ size: 20 }).base32;
    user = {
      id: userId,
      email: 'mfa@example.test',
      name: 'Test Admin',
      passwordHash: 'hash',
      status: 'ACTIVE',
      roles: [{ role: { name: 'ADMIN' } }],
      mfa: {
        secretEncrypted: encryptSecret(secret, userId),
        enabledAt: new Date(Date.now() - 1000),
        recoveryCodeHashes: [],
        failedAttempts: 0,
        blockedUntil: null,
        lastUsedTimeStep: null
      }
    };
    session = {
      id: sessionId,
      userId,
      user,
      expiresAt: new Date(Date.now() + 3600000),
      mfaVerifiedAt: new Date()
    };
    prisma.$transaction.mockImplementation((operation) => operation(prisma));
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.refreshToken.findUnique.mockImplementation(async () => session);
    prisma.user.findUnique.mockImplementation(async () => user);
    prisma.userMfa.update.mockImplementation(async ({ data }) => {
      Object.assign(user.mfa, data);
      return user.mfa;
    });
    prisma.userMfa.upsert.mockImplementation(async ({ create, update }) => {
      user.mfa = user.mfa
        ? { ...user.mfa, ...update }
        : { failedAttempts: 0, recoveryCodeHashes: [], ...create };
      return user.mfa;
    });
    prisma.userMfa.delete.mockImplementation(async () => {
      user.mfa = null;
    });
    bcrypt.compare.mockResolvedValue(true);
  });
  afterEach(() => {
    env.mfaAdminRequired = false;
  });

  it('encrypts secrets with per-user authentication and fresh nonces', () => {
    const secret = new OTPAuth.Secret().base32;
    const first = encryptSecret(secret, userId);
    expect(first).not.toContain(secret);
    expect(encryptSecret(secret, userId)).not.toBe(first);
    expect(decryptSecret(first, userId)).toBe(secret);
    expect(() => decryptSecret(first, sessionId)).toThrow();
    expect(() => decryptSecret(first + '.extra', userId)).toThrow();
  });
  it('never exposes encrypted secrets or recovery hashes in user or status responses', async () => {
    expect(serializeUser(user).mfa).toBeUndefined();
    expect(serializeUser(user).mfaEnabled).toBe(true);
    expect(await mfa.status(userId)).toEqual({ enabled: true, required: false, recoveryCodesRemaining: 0 });
  });
  it('requires the account password and binds expiring enrollment to the current session', async () => {
    user.mfa = null;
    bcrypt.compare.mockResolvedValueOnce(false);
    await expect(mfa.startSetup(userId, sessionId, { password })).rejects.toMatchObject({ statusCode: 401 });
    expect(prisma.userMfa.upsert).not.toHaveBeenCalled();
    const setup = await mfa.startSetup(userId, sessionId, { password });
    expect(setup.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(setup.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
    expect(user.mfa.pendingEncrypted).not.toContain(setup.secret);
    expect(user.mfa.pendingSessionId).toBe(sessionId);
    expect(user.mfa.pendingExpiresAt.getTime() - Date.now()).toBeLessThanOrEqual(600000);
  });
  it('rejects replacing an enabled authenticator', async () => {
    await expect(mfa.startSetup(userId, sessionId, { password })).rejects.toMatchObject({ statusCode: 409 });
  });
  it('confirms a real TOTP, revokes other sessions and returns recovery codes once', async () => {
    user.mfa = null;
    const setup = await mfa.startSetup(userId, sessionId, { password });
    const code = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setup.secret) }).generate();
    const confirmed = await mfa.confirmSetup(userId, sessionId, { code });
    expect(confirmed.recoveryCodes).toHaveLength(10);
    expect(new Set(confirmed.recoveryCodes).size).toBe(10);
    expect(user.mfa.recoveryCodeHashes).not.toContain(confirmed.recoveryCodes[0]);
    expect(user.mfa.pendingEncrypted).toBeNull();
    expect(confirmed.user.mfaEnabled).toBe(true);
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId, revokedAt: null, id: { not: sessionId } } })
    );
    expect(prisma.refreshToken.update).toHaveBeenCalledWith({
      where: { id: sessionId },
      data: { mfaVerifiedAt: expect.any(Date) }
    });
    session.mfaVerifiedAt = new Date();
    await expect(mfa.confirmSetup(userId, sessionId, { code })).rejects.toMatchObject({ statusCode: 409 });
  });
  it.each(['expired', 'other-session'])('rejects %s enrollment', async (mode) => {
    user.mfa = null;
    const setup = await mfa.startSetup(userId, sessionId, { password });
    if (mode === 'expired') user.mfa.pendingExpiresAt = new Date(0);
    else user.mfa.pendingSessionId = userId;
    const code = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setup.secret) }).generate();
    await expect(mfa.confirmSetup(userId, sessionId, { code })).rejects.toMatchObject({ statusCode: 401 });
    expect(user.mfa.enabledAt).toBeFalsy();
  });
  it('rejects TOTP replay and out-of-window tokens with the real OTP library', async () => {
    const generator = totp();
    const code = generator.generate();
    expect(await mfa.verifyFactor(prisma, user, code)).toBeNull();
    expect((await mfa.verifyFactor(prisma, user, code)).statusCode).toBe(401);
    expect(
      (await mfa.verifyFactor(prisma, user, generator.generate({ timestamp: Date.now() - 120000 })))
        .statusCode
    ).toBe(401);
  });
  it('limits five bad factors per account and resets only after the cooldown', async () => {
    const code = totp().generate();
    const bad = code === '000000' ? '111111' : '000000';
    for (let index = 1; index <= 5; index++) {
      expect((await mfa.verifyFactor(prisma, user, bad)).statusCode).toBe(index === 5 ? 429 : 401);
    }
    expect((await mfa.verifyFactor(prisma, user, code)).statusCode).toBe(429);
    user.mfa.blockedUntil = new Date(0);
    expect(await mfa.verifyFactor(prisma, user, code)).toBeNull();
    expect(user.mfa.failedAttempts).toBe(0);
  });
  it('consumes recovery codes once and binds their hashes to the account', async () => {
    const generated = generateRecoveryCodes(userId);
    user.mfa.recoveryCodeHashes = generated.recoveryCodeHashes;
    expect(await mfa.verifyFactor(prisma, user, generated.recoveryCodes[0].toUpperCase())).toBeNull();
    expect(user.mfa.recoveryCodeHashes).toHaveLength(9);
    expect((await mfa.verifyFactor(prisma, user, generated.recoveryCodes[0])).statusCode).toBe(401);
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: 'MFA_RECOVERY_CODE_USED' }) })
    );
  });
  it('does not allow pending secrets to authenticate login', async () => {
    const codes = generateRecoveryCodes(userId);
    user.mfa.recoveryCodeHashes = codes.recoveryCodeHashes;
    expect((await mfa.verifyFactor(prisma, user, codes.recoveryCodes[0], { pending: true })).statusCode).toBe(
      401
    );
  });
  it('forbids disabling mandatory Admin MFA', async () => {
    env.mfaAdminRequired = true;
    await expect(mfa.disable(userId, sessionId, { password, code: totp().generate() })).rejects.toMatchObject(
      { statusCode: 403 }
    );
    expect(prisma.userMfa.delete).not.toHaveBeenCalled();
  });
  it('regenerates hashed recovery codes and requires password plus a fresh factor', async () => {
    bcrypt.compare.mockResolvedValueOnce(false);
    await expect(
      mfa.regenerateRecoveryCodes(userId, sessionId, { password, code: totp().generate() })
    ).rejects.toMatchObject({ statusCode: 401 });
    const result = await mfa.regenerateRecoveryCodes(userId, sessionId, {
      password,
      code: totp().generate()
    });
    expect(result.recoveryCodes).toHaveLength(10);
    expect(user.mfa.recoveryCodeHashes).toHaveLength(10);
    expect(user.mfa.recoveryCodeHashes).not.toContain(result.recoveryCodes[0]);
  });
  it('disables optional MFA only after reauthentication', async () => {
    const result = await mfa.disable(userId, sessionId, { password, code: totp().generate() });
    expect(result.enabled).toBe(false);
    expect(result.user.mfaEnabled).toBe(false);
    expect(user.mfa).toBeNull();
  });
  it('rejects revoked, expired and foreign sessions', async () => {
    for (const changes of [{ revokedAt: new Date() }, { expiresAt: new Date(0) }, { userId: sessionId }]) {
      Object.assign(session, changes);
      await expect(mfa.startSetup(userId, sessionId, { password })).rejects.toMatchObject({
        statusCode: 401
      });
    }
  });
  it('requires enabled MFA proof even on enrollment routes, and restricts unenrolled Admin', () => {
    session.mfaVerifiedAt = null;
    expect(() => assertSessionMfa(session, { allowEnrollment: true })).toThrow();
    user.mfa = null;
    env.mfaAdminRequired = true;
    expect(() => assertSessionMfa(session)).toThrow();
    expect(() => assertSessionMfa(session, { allowEnrollment: true })).not.toThrow();
  });
});
