jest.mock('../../../config/prisma', () => ({
  asset: { findFirst: jest.fn() },
  auction: { findFirst: jest.fn(), count: jest.fn(), findMany: jest.fn() },
  $transaction: jest.fn((operations) => Promise.all(operations))
}));
jest.mock('../../marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({ sellerKybRequired: true })
}));
jest.mock('../../availabilities/availability.service', () => ({ list: jest.fn() }));
const prisma = require('../../../config/prisma');
const service = require('../public-catalog.service');
const availability = require('../../availabilities/availability.service');
const { serializePublicListingDetail, serializePublicAuction } = require('../public-catalog.serializer');

beforeEach(() => jest.clearAllMocks());
test('direct lookup enforces publication, category and seller eligibility; unavailable data is404', async () => {
  prisma.asset.findFirst.mockResolvedValue(null);
  await expect(service.detail('listing-id')).rejects.toMatchObject({ statusCode: 404 });
  expect(prisma.asset.findFirst).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {
        id: 'listing-id',
        status: 'ACTIVE',
        category: { is: { status: 'ACTIVE' } },
        owner: { is: { status: 'ACTIVE', verificationStatus: 'VERIFIED' } }
      }
    })
  );
  await expect(service.calendar('listing-id', { page: 1, limit: 100 })).rejects.toMatchObject({
    statusCode: 404
  });
  expect(availability.list).not.toHaveBeenCalled();
});
test('anonymous calendar uses the existing safe calendar read model, not reservation records', async () => {
  prisma.asset.findFirst.mockResolvedValue({ id: 'listing-id' });
  availability.list.mockResolvedValue({ items: [], meta: {} });
  await service.calendar('listing-id', { page: 2, limit: 20, status: 'CANCELLED' });
  expect(availability.list).toHaveBeenCalledWith('listing-id', null, {
    page: 2,
    limit: 20,
    view: 'calendar'
  });
});
test('public detail keeps actual pricing, quantity, terms and active non-location specs only', () => {
  const result = serializePublicListingDetail({
    id: 'a',
    totalQuantity: 7,
    depositAmount: 500000,
    terms: ['Berlaku'],
    metadata: { secret: 'SECRET', address: { regency: 'Jakarta', street: 'SECRET' } },
    attributeValues: [
      {
        id: 'one',
        value: 5,
        categoryAttribute: { id: 'capacity', label: 'Kapasitas', attributeType: { code: 'NUMERIC_SPEC' } }
      },
      { id: 'hidden', value: 'SECRET', categoryAttribute: { isActive: false } },
      { id: 'location', value: 'SECRET', categoryAttribute: { attributeType: { code: 'LOCATION' } } }
    ]
  });
  expect(result).toMatchObject({ totalQuantity: 7, depositAmount: 500000, terms: ['Berlaku'] });
  expect(result.attributeValues).toHaveLength(1);
  expect(JSON.stringify(result)).not.toContain('SECRET');
});
test('Reverse projection excludes private bids, buyer contact, route, exact address and metadata', () => {
  const result = serializePublicAuction({
    id: 'auction',
    title: 'Public need',
    bids: ['SECRET'],
    serviceRequest: {
      description: 'Published description',
      quantity: 6,
      maxBudget: '8000000',
      currency: 'IDR',
      buyer: { email: 'SECRET' },
      originLocation: 'SECRET',
      destinationLocation: 'SECRET',
      metadata: {
        address: { regency: 'Jakarta', street: 'SECRET' },
        secret: 'SECRET',
        referenceImages: [
          { url: '/images/curated/truck.jpg', alt: 'Truk' },
          { url: 'https://private.test/SECRET' }
        ]
      }
    }
  });
  expect(result).toMatchObject({ quantity: 6, maxBudget: 8000000, area: 'Jakarta' });
  expect(result.images).toHaveLength(1);
  expect(JSON.stringify(result)).not.toContain('SECRET');
});
test('public Reverse lookup and list apply the same live, published, active request boundary', async () => {
  prisma.auction.findFirst.mockResolvedValue(null);
  prisma.auction.count.mockResolvedValue(0);
  prisma.auction.findMany.mockResolvedValue([]);
  await expect(service.auctionDetail('id')).rejects.toMatchObject({ statusCode: 404 });
  await service.auctions({ page: 2, limit: 12 });
  const where = prisma.auction.findFirst.mock.calls[0][0].where;
  expect(where).toMatchObject({
    id: 'id',
    status: 'OPEN',
    auctionType: 'REVERSE',
    publishedAt: { not: null },
    creator: { is: { status: 'ACTIVE' } },
    serviceRequest: { is: { status: 'ON_AUCTION', category: { is: { status: 'ACTIVE' } } } }
  });
  expect(where.endAt.gt).toBeInstanceOf(Date);
  expect(prisma.auction.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 12, take: 12 }));
});
