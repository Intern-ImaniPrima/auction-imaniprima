jest.mock('../../../config/prisma', () => ({
  refreshToken: { findUnique: jest.fn() },
  $transaction: jest.fn()
}));
jest.mock('../token.service', () => ({
  verifyAccessToken: jest.fn(),
  verifyRefreshToken: jest.fn(),
  hashToken: jest.fn(() => 'hashed-token')
}));
const prisma = require('../../../config/prisma');
const { verifyAccessToken } = require('../token.service');
const { authenticateAccessToken } = require('../auth-session.service');
const { authenticateRefreshToken } = require('../auth-session.service');
const { verifyRefreshToken } = require('../token.service');
const env = require('../../../config/env');
const sessionId = '11111111-1111-4111-8111-111111111111';
const session = {
  id: sessionId,
  userId: 'buyer',
  revokedAt: null,
  expiresAt: new Date(Date.now() + 60_000),
  user: { id: 'buyer', status: 'ACTIVE', roles: [{ role: { name: 'BUYER' } }] }
};
describe('Access session validation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    verifyAccessToken.mockReturnValue({ sid: sessionId, sub: 'buyer', roles: ['ADMIN'] });
    prisma.refreshToken.findUnique.mockResolvedValue(session);
  });
  it('ignores JWT role claims and uses current database roles', async () => {
    expect((await authenticateAccessToken('token')).user.roles).toEqual(['BUYER']);
  });
  it.each([
    null,
    { ...session, userId: 'another' },
    { ...session, revokedAt: new Date() },
    { ...session, expiresAt: new Date(0) }
  ])('rejects missing, mismatched, revoked or expired sessions', async (row) => {
    prisma.refreshToken.findUnique.mockResolvedValue(row);
    await expect(authenticateAccessToken('token')).rejects.toMatchObject({ statusCode: 401 });
  });
  it('validates session IDs before querying PostgreSQL', async () => {
    verifyAccessToken.mockReturnValue({ sid: 'not-a-uuid', sub: 'buyer' });
    await expect(authenticateAccessToken('token')).rejects.toMatchObject({ statusCode: 401 });
    expect(prisma.refreshToken.findUnique).not.toHaveBeenCalled();
  });
  it('fails closed on database errors', async () => {
    prisma.refreshToken.findUnique.mockRejectedValue(new Error('Database unavailable'));
    await expect(authenticateAccessToken('token')).rejects.toThrow('Database unavailable');
  });
});

describe('Refresh session authentication for private media', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    verifyRefreshToken.mockReturnValue({ jti: sessionId, sub: 'buyer', roles: ['ADMIN'] });
    prisma.refreshToken.findUnique.mockResolvedValue(session);
  });
  it('binds the signed subject and session ID to the stored token hash and current roles', async () => {
    expect((await authenticateRefreshToken('raw-token')).user.roles).toEqual(['BUYER']);
    expect(prisma.refreshToken.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tokenHash: 'hashed-token' } })
    );
  });
  it.each([
    null,
    { ...session, id: 'another-session' },
    { ...session, userId: 'another-user' },
    { ...session, revokedAt: new Date() },
    { ...session, expiresAt: new Date(0) },
    { ...session, user: { ...session.user, status: 'SUSPENDED' } }
  ])('rejects missing or invalid refresh sessions', async (row) => {
    prisma.refreshToken.findUnique.mockResolvedValue(row);
    await expect(authenticateRefreshToken('raw-token')).rejects.toBeDefined();
  });
  it('rejects invalid session claims before database access', async () => {
    verifyRefreshToken.mockReturnValue({ jti: 'invalid', sub: 'buyer' });
    await expect(authenticateRefreshToken('raw-token')).rejects.toMatchObject({ statusCode: 401 });
    expect(prisma.refreshToken.findUnique).not.toHaveBeenCalled();
  });
  it('does not grant private access to an Admin enrollment-only session', async () => {
    const previous = env.mfaAdminRequired;
    env.mfaAdminRequired = true;
    try {
      prisma.refreshToken.findUnique.mockResolvedValue({
        ...session,
        user: { ...session.user, roles: [{ role: { name: 'ADMIN' } }] }
      });
      await expect(authenticateRefreshToken('raw-token')).rejects.toMatchObject({ statusCode: 403 });
    } finally {
      env.mfaAdminRequired = previous;
    }
  });
  it('requires the second factor when MFA is enabled', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue({
      ...session,
      mfaVerifiedAt: null,
      user: { ...session.user, mfa: { enabledAt: new Date(1) } }
    });
    await expect(authenticateRefreshToken('raw-token')).rejects.toMatchObject({ statusCode: 401 });
  });
});
