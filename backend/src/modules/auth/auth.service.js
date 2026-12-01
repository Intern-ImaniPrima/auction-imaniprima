const bcrypt = require('bcrypt');
const crypto = require('crypto');

const env = require('../../config/env');
const prisma = require('../../config/prisma');
const { AUTH_EMAIL_PURPOSES } = require('../../constants/auth-email');
const ROLES = require('../../constants/roles');
const HttpError = require('../../utils/http-error');
const logger = require('../../utils/logger');
const authEmailOutboxService = require('./auth-email-outbox.service');
const passwordPolicy = require('./password-policy.service');
const passwordThrottle = require('./password-throttle.service');
const mfaService = require('./mfa.service');
const { assertSessionMfa } = require('./mfa-policy');
const { withUserAuthLock } = require('./auth-session.service');
const { disconnectSession, disconnectUser } = require('../../realtime/socket');
const { serializeUser, userWithRolesInclude } = require('./auth.serializer');
const {
  getRefreshTokenExpiresAt,
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken
} = require('./token.service');

const PASSWORD_SALT_ROUNDS = 12;
const GENERIC_EMAIL_SENT_RESPONSE = Object.freeze({
  sent: true
});

function parseExpiresIn(expiresIn) {
  const match = String(expiresIn).match(/^(\d+)([smhd])$/);

  if (!match) {
    throw new HttpError(500, 'Token expiration format is invalid');
  }

  const value = Number(match[1]);
  const unit = match[2];
  const multipliers = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000
  };

  return value * multipliers[unit];
}

function getExpiresAt(expiresIn) {
  return new Date(Date.now() + parseExpiresIn(expiresIn));
}

function generateOpaqueToken() {
  return crypto.randomBytes(32).toString('hex');
}

function isLoopbackFrontendUrl(rawUrl) {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(rawUrl).hostname);
  } catch {
    return false;
  }
}

function buildDevDeliveryResponse(token, expiresAt) {
  const response = {
    sent: true
  };

  if (
    env.authDeliveryPreviewEnabled &&
    env.nodeEnv !== 'production' &&
    isLoopbackFrontendUrl(env.frontendBaseUrl)
  ) {
    response.expiresAt = expiresAt.toISOString();
    response.devPreview = {
      token,
      expiresAt: expiresAt.toISOString()
    };
  }

  return response;
}

async function completeAuthDeliveryRequest(startedAt, response) {
  const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
  const remainingMs = Math.max(0, env.authDeliveryMinimumResponseMs - elapsedMs);

  if (remainingMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, remainingMs));
  }

  return response;
}

async function enqueueAuthEmail({ purpose, user, token, tokenHash, expiresAt, enqueue }) {
  try {
    const queued = await enqueue({
      user,
      token,
      tokenHash,
      expiresAt
    });

    logger.info('auth_email_outbox_enqueued', {
      purpose,
      userId: user.id,
      eventId: queued.eventId
    });

    return true;
  } catch (error) {
    logger.error('auth_email_enqueue_failed', {
      purpose,
      userId: user.id,
      error: logger.serializeError(error)
    });
    return false;
  }
}

function assertTokenUsable(storedToken, invalidMessage) {
  if (!storedToken || storedToken.consumedAt || storedToken.expiresAt <= new Date()) {
    throw new HttpError(401, invalidMessage);
  }

  if (storedToken.user.status !== 'ACTIVE') {
    throw new HttpError(403, 'User account is not active');
  }
}

function buildAuthResponse(user, tokens) {
  return {
    user: serializeUser(user),
    tokens
  };
}

async function createTokenPair(user, client = prisma, mfaVerifiedAt = null) {
  const sessionId = crypto.randomUUID();
  const accessToken = signAccessToken(user, sessionId);
  const refreshToken = signRefreshToken(user, sessionId);
  const refreshTokenExpiresAt = getRefreshTokenExpiresAt();

  await client.refreshToken.create({
    data: {
      id: sessionId,
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      expiresAt: refreshTokenExpiresAt,
      mfaVerifiedAt
    }
  });

  return {
    accessToken,
    refreshToken,
    tokenType: 'Bearer',
    expiresIn: {
      accessToken: env.accessTokenExpiresIn,
      refreshToken: refreshTokenExpiresAt.toISOString()
    }
  };
}

async function register(payload) {
  const existingUser = await prisma.user.findUnique({
    where: {
      email: payload.email
    }
  });

  if (existingUser) {
    throw new HttpError(409, 'Email is already registered');
  }
  await passwordPolicy.assertNewPassword(payload.password);

  const roleName = payload.role || ROLES.BUYER;
  const role = await prisma.role.findUnique({
    where: {
      name: roleName
    }
  });

  if (!role) {
    throw new HttpError(500, `Role ${roleName} is not configured`);
  }

  const passwordHash = await bcrypt.hash(payload.password, PASSWORD_SALT_ROUNDS);

  let user;
  try {
    user = await prisma.user.create({
      data: {
        name: payload.name,
        email: payload.email,
        passwordHash,
        phone: payload.phone || null,
        roles: {
          create: {
            roleId: role.id
          }
        }
      },
      include: userWithRolesInclude
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      throw new HttpError(409, 'Email is already registered');
    }
    throw error;
  }

  const tokens = await withUserAuthLock(user.id, (tx) => createTokenPair(user, tx));

  return buildAuthResponse(user, tokens);
}

async function login(payload) {
  const user = await prisma.user.findUnique({
    where: {
      email: payload.email
    },
    include: userWithRolesInclude
  });

  if (!user) {
    throw await passwordThrottle.rejectUnknownPassword(payload.password);
  }

  const result = await withUserAuthLock(user.id, async (tx) => {
    const currentUser = await tx.user.findUnique({ where: { id: user.id }, include: userWithRolesInclude });
    if (!currentUser) throw new HttpError(401, 'Invalid email or password');
    const passwordError = await passwordThrottle.verifyPassword(tx, currentUser, payload.password);
    if (passwordError) return { error: passwordError };

    if (currentUser.status !== 'ACTIVE') {
      throw new HttpError(403, 'User account is not active');
    }

    let mfaVerifiedAt = null;
    if (currentUser.mfa?.enabledAt) {
      if (!payload.mfaCode) return { mfaRequired: true };
      const error = await mfaService.verifyFactor(tx, currentUser, payload.mfaCode);
      if (error) return { error };
      mfaVerifiedAt = new Date();
    }
    const tokens = await createTokenPair(currentUser, tx, mfaVerifiedAt);
    return buildAuthResponse(currentUser, tokens);
  });
  if (result.error) throw result.error;
  return result;
}

async function refresh(payload) {
  let decoded;

  try {
    decoded = verifyRefreshToken(payload.refreshToken);
  } catch (error) {
    if (
      error.statusCode !== 401 &&
      error.name !== 'JsonWebTokenError' &&
      error.name !== 'TokenExpiredError'
    ) {
      throw error;
    }

    throw new HttpError(401, 'Invalid refresh token');
  }

  const tokenHash = hashToken(payload.refreshToken);
  const initialToken = await prisma.refreshToken.findUnique({ where: { tokenHash } });
  if (!initialToken || initialToken.userId !== decoded.sub || initialToken.id !== decoded.jti) {
    throw new HttpError(401, 'Invalid refresh token');
  }
  return withUserAuthLock(initialToken.userId, async (tx) => {
    const storedToken = await tx.refreshToken.findUnique({
      where: {
        tokenHash
      },
      include: {
        user: {
          include: userWithRolesInclude
        }
      }
    });

    if (!storedToken || storedToken.userId !== decoded.sub) {
      throw new HttpError(401, 'Invalid refresh token');
    }

    if (storedToken.revokedAt || storedToken.expiresAt <= new Date()) {
      throw new HttpError(401, 'Refresh token is expired or revoked');
    }

    if (storedToken.user.status !== 'ACTIVE') {
      throw new HttpError(403, 'User account is not active');
    }

    assertSessionMfa(storedToken, { allowEnrollment: true });
    await tx.refreshToken.update({
      where: {
        id: storedToken.id
      },
      data: {
        revokedAt: new Date()
      }
    });
    const tokens = await createTokenPair(storedToken.user, tx, storedToken.mfaVerifiedAt || null);
    return buildAuthResponse(storedToken.user, tokens);
  });
}

async function logout(payload) {
  const session = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(payload.refreshToken) }
  });
  const result = await prisma.refreshToken.updateMany({
    where: {
      tokenHash: hashToken(payload.refreshToken),
      revokedAt: null
    },
    data: {
      revokedAt: new Date()
    }
  });
  if (session && result.count > 0) disconnectSession(session.id);

  return {
    revoked: result.count > 0
  };
}

async function resumeBrowserSession(payload) {
  let decoded;
  try {
    decoded = verifyRefreshToken(payload.refreshToken);
  } catch {
    throw new HttpError(401, 'Invalid browser session');
  }
  const tokenHash = hashToken(payload.refreshToken);
  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: { user: { include: userWithRolesInclude } }
  });
  if (
    !stored ||
    stored.id !== decoded.jti ||
    stored.userId !== decoded.sub ||
    stored.revokedAt ||
    stored.expiresAt <= new Date()
  ) {
    throw new HttpError(401, 'Browser session is expired or revoked');
  }
  if (stored.user.status !== 'ACTIVE') throw new HttpError(401, 'Browser session is not available');
  assertSessionMfa(stored, { allowEnrollment: true });
  return {
    user: serializeUser(stored.user),
    tokens: {
      accessToken: signAccessToken(stored.user, stored.id),
      tokenType: 'Bearer',
      expiresIn: { accessToken: env.accessTokenExpiresIn, refreshToken: stored.expiresAt.toISOString() }
    }
  };
}

async function requestEmailVerification(payload) {
  const startedAt = process.hrtime.bigint();
  const user = await prisma.user.findUnique({
    where: {
      email: payload.email
    }
  });

  if (!user || user.status !== 'ACTIVE' || user.emailVerifiedAt) {
    return completeAuthDeliveryRequest(startedAt, { ...GENERIC_EMAIL_SENT_RESPONSE });
  }

  const token = generateOpaqueToken();
  const tokenHash = hashToken(token);
  const expiresAt = getExpiresAt(env.emailVerificationTokenExpiresIn);

  const enqueued = await enqueueAuthEmail({
    purpose: AUTH_EMAIL_PURPOSES.EMAIL_VERIFICATION,
    user,
    token,
    tokenHash,
    expiresAt,
    enqueue: authEmailOutboxService.enqueueEmailVerification
  });

  if (!enqueued) {
    return completeAuthDeliveryRequest(startedAt, { ...GENERIC_EMAIL_SENT_RESPONSE });
  }

  return completeAuthDeliveryRequest(startedAt, buildDevDeliveryResponse(token, expiresAt));
}

async function confirmEmailVerification(payload) {
  const tokenHash = hashToken(payload.token);
  const initialToken = await prisma.emailVerificationToken.findUnique({ where: { tokenHash } });
  if (!initialToken) throw new HttpError(401, 'Invalid or expired email verification token');
  return withUserAuthLock(initialToken.userId, async (tx) => {
    const storedToken = await tx.emailVerificationToken.findUnique({
      where: {
        tokenHash: hashToken(payload.token)
      },
      include: {
        user: {
          include: userWithRolesInclude
        }
      }
    });

    assertTokenUsable(storedToken, 'Invalid or expired email verification token');

    const now = new Date();
    const user = await tx.user.update({
      where: {
        id: storedToken.userId
      },
      data: {
        emailVerifiedAt: storedToken.user.emailVerifiedAt || now
      },
      include: userWithRolesInclude
    });
    await tx.emailVerificationToken.update({
      where: {
        id: storedToken.id
      },
      data: {
        consumedAt: now
      }
    });
    await tx.emailVerificationToken.updateMany({
      where: {
        userId: storedToken.userId,
        consumedAt: null,
        id: {
          not: storedToken.id
        }
      },
      data: {
        consumedAt: now
      }
    });

    return {
      verified: true,
      user: serializeUser(user)
    };
  });
}

async function forgotPassword(payload) {
  const startedAt = process.hrtime.bigint();
  const user = await prisma.user.findUnique({
    where: {
      email: payload.email
    }
  });

  if (!user || user.status !== 'ACTIVE') {
    return completeAuthDeliveryRequest(startedAt, { ...GENERIC_EMAIL_SENT_RESPONSE });
  }

  const token = generateOpaqueToken();
  const tokenHash = hashToken(token);
  const expiresAt = getExpiresAt(env.passwordResetTokenExpiresIn);

  const enqueued = await enqueueAuthEmail({
    purpose: AUTH_EMAIL_PURPOSES.PASSWORD_RESET,
    user,
    token,
    tokenHash,
    expiresAt,
    enqueue: authEmailOutboxService.enqueuePasswordReset
  });

  if (!enqueued) {
    return completeAuthDeliveryRequest(startedAt, { ...GENERIC_EMAIL_SENT_RESPONSE });
  }

  return completeAuthDeliveryRequest(startedAt, buildDevDeliveryResponse(token, expiresAt));
}

async function resetPassword(payload) {
  const tokenHash = hashToken(payload.token);
  const initialToken = await prisma.passwordResetToken.findUnique({ where: { tokenHash } });
  if (!initialToken) throw new HttpError(401, 'Invalid or expired password reset token');
  await passwordPolicy.assertNewPassword(payload.password);
  const result = await withUserAuthLock(initialToken.userId, async (tx) => {
    const storedToken = await tx.passwordResetToken.findUnique({
      where: {
        tokenHash: hashToken(payload.token)
      },
      include: {
        user: true
      }
    });

    assertTokenUsable(storedToken, 'Invalid or expired password reset token');

    const passwordHash = await bcrypt.hash(payload.password, PASSWORD_SALT_ROUNDS);
    const now = new Date();

    await tx.user.update({
      where: {
        id: storedToken.userId
      },
      data: {
        passwordHash
      }
    });
    await passwordThrottle.clearFailures(tx, storedToken.userId);
    await tx.passwordResetToken.update({
      where: {
        id: storedToken.id
      },
      data: {
        consumedAt: now
      }
    });
    await tx.passwordResetToken.updateMany({
      where: {
        userId: storedToken.userId,
        consumedAt: null,
        id: {
          not: storedToken.id
        }
      },
      data: {
        consumedAt: now
      }
    });
    await tx.refreshToken.updateMany({
      where: {
        userId: storedToken.userId,
        revokedAt: null
      },
      data: {
        revokedAt: now
      }
    });

    return {
      reset: true
    };
  });
  disconnectUser(initialToken.userId);
  return result;
}

// Signed-in password change. Under the user lock the calling session is checked again (owner,
// not revoked, not expired, MFA policy), because the request may have passed the middleware
// just before a logout or revocation. The current password then goes through the login throttle;
// every session is revoked, live sockets of those sessions are disconnected after commit, and the
// caller gets one fresh session that keeps its verified MFA proof.
async function changePassword(auth, payload) {
  await passwordPolicy.assertNewPassword(payload.newPassword);
  const result = await withUserAuthLock(auth.userId, async (tx) => {
    const user = await tx.user.findUnique({ where: { id: auth.userId }, include: userWithRolesInclude });
    if (!user || user.status !== 'ACTIVE') throw new HttpError(401, 'Authentication is required');
    const session = auth.sessionId
      ? await tx.refreshToken.findUnique({ where: { id: auth.sessionId } })
      : null;
    if (!session || session.userId !== user.id || session.revokedAt || session.expiresAt <= new Date()) {
      throw new HttpError(401, 'Access session is expired or revoked');
    }
    assertSessionMfa({ ...session, user });

    const passwordError = await passwordThrottle.verifyPassword(tx, user, payload.currentPassword);
    if (passwordError) return { error: new HttpError(400, 'Password saat ini tidak sesuai.') };

    const mfaVerifiedAt = session.mfaVerifiedAt;
    const passwordHash = await bcrypt.hash(payload.newPassword, PASSWORD_SALT_ROUNDS);
    const now = new Date();
    await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
    await tx.passwordResetToken.updateMany({
      where: { userId: user.id, consumedAt: null },
      data: { consumedAt: now }
    });
    const revoked = await tx.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: now }
    });
    await tx.auditLog.create({
      data: {
        actorId: user.id,
        action: 'AUTH_PASSWORD_CHANGED',
        entityType: 'USER',
        entityId: user.id,
        statusCode: 200,
        metadata: { revokedSessions: revoked.count }
      }
    });
    const tokens = await createTokenPair(user, tx, mfaVerifiedAt);
    return buildAuthResponse(user, tokens);
  });
  if (result.error) throw result.error;
  // Sockets of the revoked sessions stop receiving private events now; the caller reconnects with
  // the new token it receives in this response.
  disconnectUser(auth.userId);
  return result;
}

module.exports = {
  changePassword,
  confirmEmailVerification,
  forgotPassword,
  login,
  logout,
  refresh,
  register,
  requestEmailVerification,
  resetPassword,
  resumeBrowserSession
};
