const crypto = require('node:crypto');
const OTPAuth = require('otpauth');
const QRCode = require('qrcode');
const prisma = require('../../config/prisma');
const HttpError = require('../../utils/http-error');
const { withUserAuthLock } = require('./auth-session.service');
const { userWithRolesInclude, serializeUser } = require('./auth.serializer');
const { requiresMfaEnrollment, assertSessionMfa } = require('./mfa-policy');
const passwordThrottle = require('./password-throttle.service');
const { encryptSecret, decryptSecret, hashRecoveryCode, generateRecoveryCodes } = require('./mfa-crypto');
const { disconnectUser } = require('../../realtime/socket');

const FAILURE_LIMIT = 5;
const BLOCK_MS = 15 * 60 * 1000;
const invalidFactor = () => new HttpError(401, 'Invalid or already used authentication code');

async function audit(tx, user, action) {
  await tx.auditLog.create({
    data: {
      actorId: user.id,
      actorRole: user.roles[0]?.role.name,
      action,
      entityType: 'USER',
      entityId: user.id,
      metadata: { factorType: 'TOTP' }
    }
  });
}

async function verifyFactor(tx, user, code, { pending = false } = {}) {
  const state = user.mfa;
  if (!state) return invalidFactor();
  const now = new Date();
  if (state.blockedUntil && state.blockedUntil > now) {
    return new HttpError(429, 'Too many authentication attempts. Try again later');
  }
  let update;
  if (!pending && code && /^[a-f0-9]{8}(?:-[a-f0-9]{8}){3}$/i.test(code)) {
    const hash = Buffer.from(hashRecoveryCode(code, user.id), 'hex');
    const index = state.recoveryCodeHashes.findIndex((stored) => {
      const bytes = Buffer.from(stored, 'hex');
      return bytes.length === hash.length && crypto.timingSafeEqual(bytes, hash);
    });
    if (index >= 0) {
      update = { recoveryCodeHashes: state.recoveryCodeHashes.filter((_, position) => position !== index) };
    }
  } else if (code && /^\d{6}$/.test(code)) {
    const secret = decryptSecret(pending ? state.pendingEncrypted : state.secretEncrypted, user.id);
    const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret), digits: 6, period: 30 });
    const delta = totp.validate({ token: code, timestamp: now.getTime(), window: 1 });
    const timeStep = totp.counter({ timestamp: now.getTime() }) + (delta || 0);
    if (delta !== null && (pending || state.lastUsedTimeStep == null || timeStep > state.lastUsedTimeStep)) {
      update = { lastUsedTimeStep: timeStep };
    }
  }
  if (update) {
    await tx.userMfa.update({
      where: { userId: user.id },
      data: { ...update, failedAttempts: 0, blockedUntil: null }
    });
    if (update.recoveryCodeHashes) await audit(tx, user, 'MFA_RECOVERY_CODE_USED');
    return null;
  }
  const attempts = (state.blockedUntil ? 0 : state.failedAttempts) + 1;
  await tx.userMfa.update({
    where: { userId: user.id },
    data: {
      failedAttempts: attempts,
      blockedUntil: attempts >= FAILURE_LIMIT ? new Date(now.getTime() + BLOCK_MS) : null
    }
  });
  // Return failures so the caller commits the counter before throwing outside the transaction.
  return attempts >= FAILURE_LIMIT
    ? new HttpError(429, 'Too many authentication attempts. Try again later')
    : invalidFactor();
}

async function withAccount(userId, sessionId, operation) {
  const result = await withUserAuthLock(userId, async (tx) => {
    const session = await tx.refreshToken.findUnique({
      where: { id: sessionId },
      include: { user: { include: userWithRolesInclude } }
    });
    if (!session || session.userId !== userId || session.revokedAt || session.expiresAt <= new Date()) {
      throw new HttpError(401, 'Access session is expired or revoked');
    }
    if (session.user.status !== 'ACTIVE') throw new HttpError(403, 'User account is not active');
    assertSessionMfa(session, { allowEnrollment: true });
    return operation(tx, session.user);
  });
  if (result.error) throw result.error;
  return result;
}

async function status(userId) {
  const user = await prisma.user.findUnique({ where: { id: userId }, include: userWithRolesInclude });
  if (!user) throw new HttpError(401, 'User account is not available');
  return {
    enabled: Boolean(user.mfa?.enabledAt),
    required: requiresMfaEnrollment({ ...user, mfa: null }),
    recoveryCodesRemaining: user.mfa?.enabledAt ? user.mfa.recoveryCodeHashes.length : 0
  };
}

async function startSetup(userId, sessionId, { password }) {
  return withAccount(userId, sessionId, async (tx, user) => {
    const passwordError = await passwordThrottle.verifyPassword(tx, user, password);
    if (passwordError) return { error: passwordError };
    if (user.mfa?.enabledAt) throw new HttpError(409, 'Multi-factor authentication is already enabled');
    const totp = new OTPAuth.TOTP({
      issuer: 'Imani Marketplace',
      label: user.email,
      digits: 6,
      period: 30,
      secret: new OTPAuth.Secret({ size: 20 })
    });
    const secret = totp.secret.base32;
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    const data = {
      pendingEncrypted: encryptSecret(secret, userId),
      pendingExpiresAt: expiresAt,
      pendingSessionId: sessionId
    };
    await tx.userMfa.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    return {
      secret,
      otpauthUri: totp.toString(),
      qrCodeDataUrl: await QRCode.toDataURL(totp.toString(), { width: 224, margin: 2 }),
      expiresAt
    };
  });
}

async function confirmSetup(userId, sessionId, { code }) {
  const result = await withAccount(userId, sessionId, async (tx, user) => {
    const state = user.mfa;
    if (state?.enabledAt) throw new HttpError(409, 'Multi-factor authentication is already enabled');
    if (
      !state?.pendingEncrypted ||
      !state.pendingExpiresAt ||
      state.pendingExpiresAt <= new Date() ||
      state.pendingSessionId !== sessionId
    ) {
      throw new HttpError(401, 'Authentication setup has expired. Start again');
    }
    const error = await verifyFactor(tx, user, code, { pending: true });
    if (error) return { error };
    const now = new Date();
    const { recoveryCodes, recoveryCodeHashes } = generateRecoveryCodes(userId);
    await tx.userMfa.update({
      where: { userId },
      data: {
        secretEncrypted: state.pendingEncrypted,
        enabledAt: now,
        pendingEncrypted: null,
        pendingExpiresAt: null,
        pendingSessionId: null,
        recoveryCodeHashes
      }
    });
    await tx.refreshToken.updateMany({
      where: { userId, revokedAt: null, id: { not: sessionId } },
      data: { revokedAt: now }
    });
    await tx.refreshToken.update({ where: { id: sessionId }, data: { mfaVerifiedAt: now } });
    await audit(tx, user, 'MFA_ENABLED');
    return {
      enabled: true,
      recoveryCodes,
      user: serializeUser({ ...user, mfa: { ...state, enabledAt: now } })
    };
  });
  disconnectUser(userId);
  return result;
}

async function changeFactor(userId, sessionId, { password, code }, disable) {
  const result = await withAccount(userId, sessionId, async (tx, user) => {
    if (!user.mfa?.enabledAt) throw new HttpError(409, 'Multi-factor authentication is not enabled');
    if (disable && requiresMfaEnrollment({ ...user, mfa: null }))
      throw new HttpError(403, 'Admin multi-factor authentication cannot be disabled');
    const passwordError = await passwordThrottle.verifyPassword(tx, user, password);
    if (passwordError) return { error: passwordError };
    const error = await verifyFactor(tx, user, code);
    if (error) return { error };
    const now = new Date();
    await tx.refreshToken.updateMany({
      where: { userId, revokedAt: null, id: { not: sessionId } },
      data: { revokedAt: now }
    });
    if (disable) {
      await tx.userMfa.delete({ where: { userId } });
      await tx.refreshToken.update({ where: { id: sessionId }, data: { mfaVerifiedAt: null } });
      await audit(tx, user, 'MFA_DISABLED');
      return { enabled: false, user: serializeUser({ ...user, mfa: null }) };
    }
    const { recoveryCodes, recoveryCodeHashes } = generateRecoveryCodes(userId);
    await tx.userMfa.update({ where: { userId }, data: { recoveryCodeHashes } });
    await audit(tx, user, 'MFA_RECOVERY_CODES_REGENERATED');
    return { enabled: true, recoveryCodes };
  });
  disconnectUser(userId);
  return result;
}

module.exports = {
  status,
  startSetup,
  confirmSetup,
  verifyFactor,
  disable: (...args) => changeFactor(...args, true),
  regenerateRecoveryCodes: (...args) => changeFactor(...args, false)
};
