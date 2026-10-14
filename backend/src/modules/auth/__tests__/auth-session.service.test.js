jest.mock('../../../config/prisma', () => ({
  refreshToken: { findUnique: jest.fn() },
  $transaction: jest.fn()
}));
jest.mock('../token.service', () => ({ verifyAccessToken: jest.fn() }));
const prisma = require('../../../config/prisma');
const { verifyAccessToken } = require('../token.service');
const { authenticateAccessToken } = require('../auth-session.service');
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
