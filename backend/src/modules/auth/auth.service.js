const bcrypt = require('bcrypt');

const env = require('../../config/env');
const prisma = require('../../config/prisma');
const ROLES = require('../../constants/roles');
const HttpError = require('../../utils/http-error');
const { serializeUser, userWithRolesInclude } = require('./auth.serializer');
const {
  getRefreshTokenExpiresAt,
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken
} = require('./token.service');

const PASSWORD_SALT_ROUNDS = 12;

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
    if (error.statusCode !== 401 && error.name !== 'JsonWebTokenError' && error.name !== 'TokenExpiredError') {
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
      user: userWithRolesInclude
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

module.exports = {
  login,
  logout,
  refresh,
  register
};
