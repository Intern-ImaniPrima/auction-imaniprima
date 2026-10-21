jest.mock('../../../config/prisma', () => ({
  user: { findUnique: jest.fn() },
  asset: { count: jest.fn(), findMany: jest.fn() }
}));
jest.mock('../../marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({ sellerKybRequired: true, defaultCurrency: 'IDR' })
}));
const prisma = require('../../../config/prisma');
const service = require('../member.service');
const user = {
  id: 'member',
  name: 'Member',
  status: 'ACTIVE',
  verificationStatus: 'VERIFIED',
  createdAt: new Date(),
  email: 'private@example.test',
  phone: 'private',
  roles: [{ role: { name: 'BUYER' } }]
};
describe('Marketplace profile privacy', () => {
  beforeEach(() => jest.clearAllMocks());
  it('allowlists identity and omits email, phone, status and documents', async () => {
    prisma.user.findUnique.mockResolvedValue(user);
    const result = await service.profile(user.id, {});
    expect(result.member).toEqual({
      id: user.id,
      name: user.name,
      role: 'BUYER',
      verified: true,
      joinedAt: user.createdAt
    });
    expect(result.listings.items).toEqual([]);
    expect(prisma.asset.findMany).not.toHaveBeenCalled();
  });
  it.each(['SUSPENDED', 'DELETED'])('hides %s accounts', async (status) => {
    prisma.user.findUnique.mockResolvedValue({ ...user, status });
    await expect(service.profile(user.id, {})).rejects.toMatchObject({ statusCode: 404 });
  });
  it('does not expose admin identities as marketplace members', async () => {
    prisma.user.findUnique.mockResolvedValue({ ...user, roles: [{ role: { name: 'ADMIN' } }] });
    await expect(service.profile(user.id, {})).rejects.toThrow('Profil marketplace tidak ditemukan');
  });
  it('only queries active listings under an active category and applies pagination', async () => {
    prisma.user.findUnique.mockResolvedValue({ ...user, roles: [{ role: { name: 'VENDOR' } }] });
    prisma.asset.count.mockResolvedValue(0);
    prisma.asset.findMany.mockResolvedValue([]);
    await service.profile(user.id, { page: 2, q: 'Ruang' });
    expect(prisma.asset.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          ownerId: user.id,
          status: 'ACTIVE',
          category: { is: { status: 'ACTIVE' } },
          name: { contains: 'Ruang', mode: 'insensitive' }
        },
        skip: 12,
        take: 12
      })
    );
  });
});
