jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  asset: { findUnique: jest.fn() }
}));
jest.mock('../../marketplace-config/marketplace-config.service', () => ({ ensureConfig: jest.fn() }));
const prisma = require('../../../config/prisma');
const config = require('../../marketplace-config/marketplace-config.service');
const { serializeAsset } = require('../asset.serializer');
const assets = require('../asset.service');
const availabilities = require('../../availabilities/availability.service');
const buyer = { userId: 'buyer', roles: ['BUYER'] };
const seller = { userId: 'seller', roles: ['VENDOR'] };
const admin = { userId: 'admin', roles: ['ADMIN'] };
const listing = {
  id: 'listing',
  ownerId: seller.userId,
  name: 'Public resource',
  status: 'ACTIVE',
  owner: { id: seller.userId, name: 'Seller', email: 'seller@example.test', status: 'ACTIVE' },
  reviewer: { id: admin.userId, name: 'Admin', email: 'admin@example.test' },
  reviewerId: admin.userId,
  reviewNote: 'Internal review note',
  reviewedAt: new Date(),
  category: { id: 'category', status: 'ACTIVE' }
};

beforeEach(() => {
  jest.clearAllMocks();
  config.ensureConfig.mockResolvedValue({ sellerKybRequired: true });
});

it.each([undefined, buyer, { userId: 'another-seller', roles: ['VENDOR'] }])(
  'does not disclose review internals or contact email to a public viewer %j',
  (auth) => {
    const result = serializeAsset(listing, auth);
    expect(result.owner).toMatchObject({ id: seller.userId, name: 'Seller', email: null });
    expect(result).toMatchObject({ reviewer: null, reviewerId: null, reviewNote: null, reviewedAt: null });
  }
);
it.each([seller, admin])('retains review information for owner/admin %j', (auth) => {
  const result = serializeAsset(listing, auth);
  expect(result.reviewNote).toBe(listing.reviewNote);
  expect(result.reviewerId).toBe(admin.userId);
  expect(result.owner.email).toBe(listing.owner.email);
});

it.each(['asset', 'calendar'])(
  'requires the existing public policy at the %s detail lookup',
  async (kind) => {
    prisma.asset.findUnique.mockResolvedValue(null);
    await expect(
      kind === 'asset' ? assets.getById(listing.id, buyer) : availabilities.list(listing.id, buyer, {})
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(prisma.asset.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: listing.id,
          OR: [
            { ownerId: buyer.userId },
            {
              status: 'ACTIVE',
              category: { is: { status: 'ACTIVE' } },
              owner: { is: { status: 'ACTIVE', verificationStatus: 'VERIFIED' } }
            }
          ]
        }
      })
    );
  }
);
