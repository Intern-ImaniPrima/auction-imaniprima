process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';

jest.mock('bcrypt', () => ({ compare: jest.fn(), hash: jest.fn() }));
jest.mock('jsonwebtoken', () => ({ sign: jest.fn(), verify: jest.fn() }));
jest.mock('../password-policy.service', () => ({ assertNewPassword: jest.fn() }));
jest.mock('../../../realtime/socket', () => ({ disconnectUser: jest.fn(), disconnectSession: jest.fn() }));
jest.mock('../auth-email-outbox.service', () => ({
  enqueueEmailVerification: jest.fn(),
  enqueuePasswordReset: jest.fn()
}));
jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
  userPasswordThrottle: { findUnique: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn() },
  auditLog: { create: jest.fn() },
  refreshToken: { create: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn() },
  passwordResetToken: { updateMany: jest.fn() },
  user: { findUnique: jest.fn(), update: jest.fn() }
}));

const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const prisma = require('../../../config/prisma');
const { disconnectUser } = require('../../../realtime/socket');
const authService = require('../auth.service');

const user = (overrides = {}) => ({
  id: 'user-1',
  name: 'Buyer',
  email: 'buyer@example.test',
  passwordHash: 'old-hash',
  status: 'ACTIVE',
  verificationStatus: 'VERIFIED',
  roles: [{ role: { name: 'BUYER' } }],
  mfa: null,
  createdAt: new Date('2026-11-01T00:00:00Z'),
  ...overrides
});
const session = (overrides = {}) => ({
  id: 'session-1',
  userId: 'user-1',
  revokedAt: null,
  expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  mfaVerifiedAt: null,
  ...overrides
});
const auth = { userId: 'user-1', sessionId: 'session-1', roles: ['BUYER'] };
const payload = { currentPassword: 'Old-password#1', newPassword: 'New-password#2' };

describe('changePassword session revalidation (review findings P2)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation((operation) => operation(prisma));
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.userPasswordThrottle.findUnique.mockResolvedValue(null);
    prisma.refreshToken.updateMany.mockResolvedValue({ count: 2 });
    prisma.refreshToken.create.mockResolvedValue({});
    prisma.passwordResetToken.updateMany.mockResolvedValue({ count: 0 });
    prisma.auditLog.create.mockResolvedValue({});
    prisma.user.update.mockResolvedValue({});
    prisma.user.findUnique.mockResolvedValue(user());
    bcrypt.compare.mockResolvedValue(true);
    bcrypt.hash.mockResolvedValue('new-hash');
    jwt.sign.mockReturnValueOnce('access-token').mockReturnValueOnce('refresh-token');
  });

  const expectNoMutation = () => {
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    expect(disconnectUser).not.toHaveBeenCalled();
  };

  it.each([
    ['revoked', session({ revokedAt: new Date() })],
    ['expired', session({ expiresAt: new Date(Date.now() - 1000) })],
    ['missing', null],
    ['owned by another user', session({ userId: 'user-2' })]
  ])('rejects a %s calling session without changing anything', async (_label, stored) => {
    prisma.refreshToken.findUnique.mockResolvedValue(stored);
    await expect(authService.changePassword(auth, payload)).rejects.toMatchObject({ statusCode: 401 });
    expectNoMutation();
    expect(bcrypt.compare).not.toHaveBeenCalled();
  });

  it('rejects a session that lacks the MFA proof the account requires', async () => {
    prisma.user.findUnique.mockResolvedValue(user({ mfa: { enabledAt: new Date('2026-11-02T00:00:00Z') } }));
    prisma.refreshToken.findUnique.mockResolvedValue(session({ mfaVerifiedAt: null }));
    await expect(authService.changePassword(auth, payload)).rejects.toMatchObject({ statusCode: 401 });
    expectNoMutation();
  });

  it('keeps the password when the current password is wrong', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(session());
    bcrypt.compare.mockResolvedValue(false);
    await expect(authService.changePassword(auth, payload)).rejects.toMatchObject({ statusCode: 400 });
    expectNoMutation();
  });

  it('changes the password, keeps the verified MFA proof and disconnects old sockets once', async () => {
    const verifiedAt = new Date('2026-11-03T00:00:00Z');
    prisma.user.findUnique.mockResolvedValue(user({ mfa: { enabledAt: new Date('2026-11-02T00:00:00Z') } }));
    prisma.refreshToken.findUnique.mockResolvedValue(session({ mfaVerifiedAt: verifiedAt }));
    const result = await authService.changePassword(auth, payload);
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { passwordHash: 'new-hash' }
    });
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-1', revokedAt: null } })
    );
    expect(prisma.refreshToken.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ mfaVerifiedAt: verifiedAt }) })
    );
    expect(disconnectUser).toHaveBeenCalledTimes(1);
    expect(disconnectUser).toHaveBeenCalledWith('user-1');
    expect(result.tokens.accessToken).toBe('access-token');
  });
});
