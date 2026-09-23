const bcrypt = require('bcrypt');
const crypto = require('crypto');

const env = require('../../config/env');
const prisma = require('../../config/prisma');
const { AUTH_EMAIL_PURPOSES } = require('../../constants/auth-email');
const ROLES = require('../../constants/roles');
const HttpError = require('../../utils/http-error');
const logger = require('../../utils/logger');
const authEmailOutboxService = require('./auth-email-outbox.service');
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

function buildDevDeliveryResponse(token, expiresAt) {
  const response = {
    sent: true
  };

  if (env.authDeliveryPreviewEnabled) {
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

async function createTokenPair(user, client = prisma) {
  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user);
  const refreshTokenExpiresAt = getRefreshTokenExpiresAt();

  await client.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      expiresAt: refreshTokenExpiresAt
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

  const user = await prisma.user.create({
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

  const tokens = await createTokenPair(user);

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
    throw new HttpError(401, 'Invalid email or password');
  }

  const passwordMatches = await bcrypt.compare(payload.password, user.passwordHash);

  if (!passwordMatches) {
    throw new HttpError(401, 'Invalid email or password');
  }

  if (user.status !== 'ACTIVE') {
    throw new HttpError(403, 'User account is not active');
  }

  const tokens = await createTokenPair(user);

  return buildAuthResponse(user, tokens);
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
  const storedToken = await prisma.refreshToken.findUnique({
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

  const accessToken = signAccessToken(storedToken.user);
  const refreshToken = signRefreshToken(storedToken.user);
  const refreshTokenExpiresAt = getRefreshTokenExpiresAt();

  await prisma.$transaction([
    prisma.refreshToken.update({
      where: {
        id: storedToken.id
      },
      data: {
        revokedAt: new Date()
      }
    }),
    prisma.refreshToken.create({
      data: {
        userId: storedToken.userId,
        tokenHash: hashToken(refreshToken),
        expiresAt: refreshTokenExpiresAt
      }
    })
  ]);

  return buildAuthResponse(storedToken.user, {
    accessToken,
    refreshToken,
    tokenType: 'Bearer',
    expiresIn: {
      accessToken: env.accessTokenExpiresIn,
      refreshToken: refreshTokenExpiresAt.toISOString()
    }
  });
}

async function logout(payload) {
  const result = await prisma.refreshToken.updateMany({
    where: {
      tokenHash: hashToken(payload.refreshToken),
      revokedAt: null
    },
    data: {
      revokedAt: new Date()
    }
  });

  return {
    revoked: result.count > 0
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
  const storedToken = await prisma.emailVerificationToken.findUnique({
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
  const [user] = await prisma.$transaction([
    prisma.user.update({
      where: {
        id: storedToken.userId
      },
      data: {
        emailVerifiedAt: storedToken.user.emailVerifiedAt || now
      },
      include: userWithRolesInclude
    }),
    prisma.emailVerificationToken.update({
      where: {
        id: storedToken.id
      },
      data: {
        consumedAt: now
      }
    }),
    prisma.emailVerificationToken.updateMany({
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
    })
  ]);

  return {
    verified: true,
    user: serializeUser(user)
  };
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
  const storedToken = await prisma.passwordResetToken.findUnique({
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

  await prisma.$transaction([
    prisma.user.update({
      where: {
        id: storedToken.userId
      },
      data: {
        passwordHash
      }
    }),
    prisma.passwordResetToken.update({
      where: {
        id: storedToken.id
      },
      data: {
        consumedAt: now
      }
    }),
    prisma.passwordResetToken.updateMany({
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
    }),
    prisma.refreshToken.updateMany({
      where: {
        userId: storedToken.userId,
        revokedAt: null
      },
      data: {
        revokedAt: now
      }
    })
  ]);

  return {
    reset: true
  };
}

module.exports = {
  confirmEmailVerification,
  forgotPassword,
  login,
  logout,
  refresh,
  register,
  requestEmailVerification,
  resetPassword
};
