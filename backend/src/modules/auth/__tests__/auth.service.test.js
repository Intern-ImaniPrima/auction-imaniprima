process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.ACCESS_TOKEN_EXPIRES_IN = '15m';
process.env.REFRESH_TOKEN_EXPIRES_IN = '7d';

jest.mock('bcrypt', () => ({
  compare: jest.fn(),
  hash: jest.fn()
}));

jest.mock('jsonwebtoken', () => ({
  sign: jest.fn(),
  verify: jest.fn()
}));

jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  refreshToken: {
    create: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  },
  role: {
    findUnique: jest.fn()
  },
  user: {
    create: jest.fn(),
    findUnique: jest.fn()
  }
}));

const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const prisma = require('../../../config/prisma');
const ROLES = require('../../../constants/roles');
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
    jwt.sign.mockReturnValueOnce('access-token').mockReturnValueOnce('refresh-token');
    prisma.refreshToken.create.mockResolvedValue({});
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
      password: 'password123',
      role: ROLES.BUYER
    });

    expect(bcrypt.hash).toHaveBeenCalledWith('password123', 12);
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
      type: 'refresh'
    });
    prisma.refreshToken.findUnique.mockResolvedValue(storedToken);
    prisma.refreshToken.update.mockReturnValue({ operation: 'update' });
    prisma.refreshToken.create.mockReturnValue({ operation: 'create' });
    prisma.$transaction.mockResolvedValue([]);

    const result = await authService.refresh({
      refreshToken: 'old-refresh-token'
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
    expect(prisma.$transaction).toHaveBeenCalledWith([{ operation: 'update' }, { operation: 'create' }]);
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
});
