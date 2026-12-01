process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.ACCESS_TOKEN_EXPIRES_IN = '15m';
process.env.REFRESH_TOKEN_EXPIRES_IN = '7d';
process.env.EMAIL_VERIFICATION_TOKEN_EXPIRES_IN = '24h';
process.env.PASSWORD_RESET_TOKEN_EXPIRES_IN = '1h';

jest.mock('bcrypt', () => ({
  compare: jest.fn(),
  hash: jest.fn()
}));

jest.mock('jsonwebtoken', () => ({
  sign: jest.fn(),
  verify: jest.fn()
}));

jest.mock('../../../utils/logger', () => ({
  error: jest.fn(),
  info: jest.fn(),
  serializeError: jest.fn((error) => ({
    name: error.name,
    message: error.message
  }))
}));

jest.mock('../auth-email-outbox.service', () => ({
  enqueueEmailVerification: jest.fn(),
  enqueuePasswordReset: jest.fn()
}));

jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
  userPasswordThrottle: {
    findUnique: jest.fn(),
    upsert: jest.fn(),
    deleteMany: jest.fn()
  },
  auditLog: { create: jest.fn() },
  refreshToken: {
    create: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  },
  emailVerificationToken: {
    create: jest.fn(),
    deleteMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  },
  passwordResetToken: {
    create: jest.fn(),
    deleteMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  },
  role: {
    findUnique: jest.fn()
  },
  user: {
    create: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn()
  }
}));

const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const env = require('../../../config/env');
const prisma = require('../../../config/prisma');
const ROLES = require('../../../constants/roles');
const logger = require('../../../utils/logger');
const authEmailOutboxService = require('../auth-email-outbox.service');
const authService = require('../auth.service');

const buyerRole = {
  id: 'role-buyer',
  name: ROLES.BUYER
};

function createUser(overrides = {}) {
  return {
    id: 'user-1',
    name: 'Test User',
    email: 'test@example.com',
    emailVerifiedAt: null,
    passwordHash: 'hashed-password',
    phone: null,
    verificationStatus: 'UNVERIFIED',
    status: 'ACTIVE',
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    roles: [
      {
        role: buyerRole
      }
    ],
    ...overrides
  };
}

describe('Auth service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.userPasswordThrottle.findUnique.mockResolvedValue(null);
    jwt.sign.mockReset();
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.$transaction.mockImplementation((operation) => operation(prisma));
    jwt.sign.mockReturnValueOnce('access-token').mockReturnValueOnce('refresh-token');
    prisma.refreshToken.create.mockResolvedValue({});
    authEmailOutboxService.enqueueEmailVerification.mockResolvedValue({
      eventId: 'email-outbox-event'
    });
    authEmailOutboxService.enqueuePasswordReset.mockResolvedValue({
      eventId: 'password-outbox-event'
    });
  });

  it('registers a new user with hashed password and stored refresh token', async () => {
    const createdUser = createUser();

    prisma.user.findUnique.mockResolvedValue(null);
    prisma.role.findUnique.mockResolvedValue(buyerRole);
    bcrypt.hash.mockResolvedValue('hashed-password');
    prisma.user.create.mockResolvedValue(createdUser);

    const result = await authService.register({
      name: 'Test User',
      email: 'test@example.com',
      password: 'a distinct testing passphrase',
      role: ROLES.BUYER
    });

    expect(bcrypt.hash).toHaveBeenCalledWith('a distinct testing passphrase', 12);
    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'test@example.com',
          passwordHash: 'hashed-password',
          roles: {
            create: {
              roleId: buyerRole.id
            }
          }
        })
      })
    );
    expect(prisma.refreshToken.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: createdUser.id,
        tokenHash: expect.any(String),
        expiresAt: expect.any(Date)
      })
    });
    expect(result.user.passwordHash).toBeUndefined();
    expect(result.user.roles).toEqual([ROLES.BUYER]);
    expect(result.tokens.accessToken).toBe('access-token');
    expect(result.tokens.refreshToken).toBe('refresh-token');
  });

  it('rejects duplicate registration email', async () => {
    prisma.user.findUnique.mockResolvedValue(createUser());

    await expect(
      authService.register({
        name: 'Test User',
        email: 'test@example.com',
        password: 'password123',
        role: ROLES.BUYER
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Email is already registered'
    });

    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('rejects a common password before hashing or creating an account', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(
      authService.register({ name: 'Buyer', email: 'test@example.com', password: 'passwordpassword' })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(bcrypt.hash).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('logs in an active user with a matching password', async () => {
    prisma.user.findUnique.mockResolvedValue(createUser());
    bcrypt.compare.mockResolvedValue(true);

    const result = await authService.login({
      email: 'test@example.com',
      password: 'password123'
    });

    expect(bcrypt.compare).toHaveBeenCalledWith('password123', 'hashed-password');
    expect(result.user.email).toBe('test@example.com');
    expect(result.tokens.tokenType).toBe('Bearer');
  });

  it('rejects login with invalid credentials', async () => {
    prisma.user.findUnique.mockResolvedValue(createUser());
    bcrypt.compare.mockResolvedValue(false);

    await expect(
      authService.login({
        email: 'test@example.com',
        password: 'wrong-password'
      })
    ).rejects.toMatchObject({
      statusCode: 401,
      message: 'Invalid email or password'
    });
  });
  it('performs bcrypt work for unknown emails without creating a session', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    bcrypt.compare.mockResolvedValue(false);
    await expect(
      authService.login({ email: 'unknown@example.test', password: 'wrong-password' })
    ).rejects.toMatchObject({ statusCode: 401, message: 'Invalid email or password' });
    expect(bcrypt.compare).toHaveBeenCalledWith('wrong-password', expect.stringMatching(/^\$2b\$12\$/));
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('rotates a valid refresh token', async () => {
    const user = createUser();
    const storedToken = {
      id: 'refresh-token-id',
      userId: user.id,
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      user
    };

    jwt.verify.mockReturnValue({
      sub: user.id,
      type: 'refresh',
      jti: storedToken.id,
      exp: Math.floor(Date.now() / 1000) + 3600
    });
    prisma.refreshToken.findUnique.mockResolvedValue(storedToken);
    prisma.refreshToken.update.mockReturnValue({ operation: 'update' });
    prisma.refreshToken.create.mockReturnValue({ operation: 'create' });

    const result = await authService.refresh({
      refreshToken: 'old-refresh-token'
    });

    expect(prisma.refreshToken.findUnique).toHaveBeenCalledWith({
      where: {
        tokenHash: expect.any(String)
      },
      include: {
        user: {
          include: {
            mfa: true,
            roles: {
              include: {
                role: true
              }
            }
          }
        }
      }
    });
    expect(prisma.refreshToken.update).toHaveBeenCalledWith({
      where: {
        id: storedToken.id
      },
      data: {
        revokedAt: expect.any(Date)
      }
    });
    expect(prisma.refreshToken.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: user.id,
        tokenHash: expect.any(String),
        expiresAt: expect.any(Date)
      })
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function));
    expect(result.tokens.accessToken).toBe('access-token');
    expect(result.tokens.refreshToken).toBe('refresh-token');
  });

  it('revokes refresh token on logout', async () => {
    prisma.refreshToken.updateMany.mockResolvedValue({
      count: 1
    });

    const result = await authService.logout({
      refreshToken: 'refresh-token'
    });

    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: {
        tokenHash: expect.any(String),
        revokedAt: null
      },
      data: {
        revokedAt: expect.any(Date)
      }
    });
    expect(result.revoked).toBe(true);
  });

  it('queues email verification for an active unverified user', async () => {
    const user = createUser();
    prisma.user.findUnique.mockResolvedValue(user);

    const result = await authService.requestEmailVerification({
      email: 'test@example.com'
    });

    expect(authEmailOutboxService.enqueueEmailVerification).toHaveBeenCalledWith({
      user,
      token: expect.any(String),
      tokenHash: expect.any(String),
      expiresAt: expect.any(Date)
    });
    expect(result).toEqual({
      sent: true
    });
  });

  it('returns generic email verification response when user does not exist', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    const result = await authService.requestEmailVerification({
      email: 'missing@example.com'
    });

    expect(result).toEqual({
      sent: true
    });
    expect(authEmailOutboxService.enqueueEmailVerification).not.toHaveBeenCalled();
  });

  it('only exposes the verification token when delivery preview is explicitly enabled', async () => {
    const previousSetting = env.authDeliveryPreviewEnabled;
    env.authDeliveryPreviewEnabled = true;
    prisma.user.findUnique.mockResolvedValue(createUser());

    try {
      const result = await authService.requestEmailVerification({
        email: 'test@example.com'
      });

      expect(result).toMatchObject({
        sent: true,
        expiresAt: expect.any(String),
        devPreview: {
          token: expect.stringMatching(/^[a-f0-9]{64}$/),
          expiresAt: expect.any(String)
        }
      });
    } finally {
      env.authDeliveryPreviewEnabled = previousSetting;
    }
  });

  it('returns a generic response when email verification cannot be queued', async () => {
    prisma.user.findUnique.mockResolvedValue(createUser());
    authEmailOutboxService.enqueueEmailVerification.mockRejectedValue(new Error('Database unavailable'));

    const result = await authService.requestEmailVerification({
      email: 'test@example.com'
    });

    expect(result).toEqual({
      sent: true
    });
    expect(logger.error).toHaveBeenCalledWith(
      'auth_email_enqueue_failed',
      expect.objectContaining({
        purpose: 'EMAIL_VERIFICATION',
        userId: 'user-1'
      })
    );
  });

  it('confirms a valid email verification token and consumes active tokens', async () => {
    const user = createUser();
    const storedToken = {
      id: 'email-token-id',
      userId: user.id,
      consumedAt: null,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      user
    };

    prisma.emailVerificationToken.findUnique.mockResolvedValue(storedToken);
    prisma.user.update.mockReturnValue({
      ...user,
      emailVerifiedAt: new Date('2026-07-08T00:00:00.000Z')
    });
    prisma.emailVerificationToken.update.mockReturnValue({ operation: 'consume' });
    prisma.emailVerificationToken.updateMany.mockReturnValue({ operation: 'consume-many' });

    const result = await authService.confirmEmailVerification({
      token: 'email-verification-token'
    });

    expect(prisma.emailVerificationToken.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tokenHash: expect.any(String)
        }
      })
    );
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: user.id
        },
        data: {
          emailVerifiedAt: expect.any(Date)
        }
      })
    );
    expect(result.verified).toBe(true);
    expect(result.user.emailVerifiedAt).toBeTruthy();
  });

  it('queues password reset for an active user without leaking unknown email', async () => {
    const user = createUser();
    prisma.user.findUnique.mockResolvedValue(user);

    const result = await authService.forgotPassword({
      email: 'test@example.com'
    });

    expect(authEmailOutboxService.enqueuePasswordReset).toHaveBeenCalledWith({
      user,
      token: expect.any(String),
      tokenHash: expect.any(String),
      expiresAt: expect.any(Date)
    });
    expect(result).toEqual({
      sent: true
    });
  });

  it('holds an unknown password recovery response for the configured minimum duration', async () => {
    const previousSetting = env.authDeliveryMinimumResponseMs;
    env.authDeliveryMinimumResponseMs = 500;
    prisma.user.findUnique.mockResolvedValue(null);
    jest.useFakeTimers();

    try {
      const resultPromise = authService.forgotPassword({
        email: 'missing@example.com'
      });
      let settled = false;
      resultPromise.then(() => {
        settled = true;
      });

      await jest.advanceTimersByTimeAsync(499);
      expect(settled).toBe(false);

      await jest.advanceTimersByTimeAsync(1);
      await expect(resultPromise).resolves.toEqual({
        sent: true
      });
    } finally {
      jest.useRealTimers();
      env.authDeliveryMinimumResponseMs = previousSetting;
    }
  });

  it('returns a generic response when password reset cannot be queued', async () => {
    prisma.user.findUnique.mockResolvedValue(createUser());
    authEmailOutboxService.enqueuePasswordReset.mockRejectedValue(new Error('Database unavailable'));

    const result = await authService.forgotPassword({
      email: 'test@example.com'
    });

    expect(result).toEqual({
      sent: true
    });
    expect(logger.error).toHaveBeenCalledWith(
      'auth_email_enqueue_failed',
      expect.objectContaining({
        purpose: 'PASSWORD_RESET',
        userId: 'user-1'
      })
    );
  });

  it('resets password, consumes reset tokens, and revokes refresh tokens', async () => {
    const user = createUser();
    const storedToken = {
      id: 'reset-token-id',
      userId: user.id,
      consumedAt: null,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      user
    };

    prisma.passwordResetToken.findUnique.mockResolvedValue(storedToken);
    bcrypt.hash.mockResolvedValue('new-hashed-password');
    prisma.user.update.mockReturnValue({ operation: 'update-user' });
    prisma.passwordResetToken.update.mockReturnValue({ operation: 'consume-token' });
    prisma.passwordResetToken.updateMany.mockReturnValue({ operation: 'consume-other-tokens' });
    prisma.refreshToken.updateMany.mockReturnValue({ operation: 'revoke-refresh-tokens' });

    const result = await authService.resetPassword({
      token: 'password-reset-token',
      password: 'new-password123'
    });

    expect(bcrypt.hash).toHaveBeenCalledWith('new-password123', 12);
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: {
        id: user.id
      },
      data: {
        passwordHash: 'new-hashed-password'
      }
    });
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: {
        userId: user.id,
        revokedAt: null
      },
      data: {
        revokedAt: expect.any(Date)
      }
    });
    expect(result.reset).toBe(true);
  });

  it('rejects expired password reset token', async () => {
    prisma.passwordResetToken.findUnique.mockResolvedValue({
      id: 'reset-token-id',
      userId: 'user-1',
      consumedAt: null,
      expiresAt: new Date(Date.now() - 1000),
      user: createUser()
    });

    await expect(
      authService.resetPassword({
        token: 'expired-token',
        password: 'new-password123'
      })
    ).rejects.toMatchObject({
      statusCode: 401,
      message: 'Invalid or expired password reset token'
    });

    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('does not change the password or consume a recovery token when screening rejects it', async () => {
    prisma.passwordResetToken.findUnique.mockResolvedValue({ userId: 'user-1' });
    await expect(
      authService.resetPassword({ token: 'valid-reset-token', password: 'passwordpassword' })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(bcrypt.hash).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.passwordResetToken.update).not.toHaveBeenCalled();
    expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
  });

  it('maps concurrent duplicate email registration P2002 errors to 409 Conflict', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.role.findUnique.mockResolvedValue(buyerRole);
    bcrypt.hash.mockResolvedValue('hashed');
    const p2002 = new Error('Unique violation');
    p2002.code = 'P2002';
    prisma.user.create.mockRejectedValue(p2002);

    await expect(
      authService.register({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword1!'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Email is already registered'
    });
  });
});
