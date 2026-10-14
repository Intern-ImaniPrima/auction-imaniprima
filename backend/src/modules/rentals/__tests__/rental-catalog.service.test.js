jest.mock('../../../config/prisma', () => ({
  asset: {
    count: jest.fn(),
    findMany: jest.fn(),
    groupBy: jest.fn()
  },
  assetAvailability: {
    count: jest.fn(),
    groupBy: jest.fn()
  }
}));

jest.mock('../../assets/asset.service', () => ({
  buildAttributeFilterConditions: jest.fn()
}));

const prisma = require('../../../config/prisma');
const { buildAttributeFilterConditions } = require('../../assets/asset.service');
const rentalCatalogService = require('../rental-catalog.service');

const buyerId = '11111111-1111-4111-8111-111111111111';
const categoryId = '22222222-2222-4222-8222-222222222222';
const firstAssetId = '33333333-3333-4333-8333-333333333333';
const secondAssetId = '44444444-4444-4444-8444-444444444444';

function createAsset(id, name, priceAmount) {
  return {
    id,
    ownerId: '55555555-5555-4555-8555-555555555555',
    categoryId,
    name,
    description: `${name} description`,
    assetType: 'OTHER',
    status: 'ACTIVE',
    baseLocation: 'Jakarta',
    serviceArea: 'Jabodetabek',
    capacityValue: 20,
    capacityUnit: 'orang',
    metadata: null,
    submittedAt: null,
    reviewerId: null,
    reviewedAt: null,
    reviewNote: null,
    createdAt: new Date('2026-09-01T00:00:00.000Z'),
    updatedAt: new Date('2026-09-01T00:00:00.000Z'),
    owner: null,
    reviewer: null,
    category: null,
    media: [],
    attributeValues: [],
    availabilities: [
      {
        id: `${id.slice(0, 8)}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
        assetId: id,
        status: 'AVAILABLE',
        startAt: new Date('2030-01-10T08:00:00.000Z'),
        endAt: new Date('2030-01-10T12:00:00.000Z'),
        priceAmount,
        currency: 'IDR',
        notes: null,
        createdAt: new Date('2026-09-01T00:00:00.000Z'),
        updatedAt: new Date('2026-09-01T00:00:00.000Z')
      }
    ]
  };
}

describe('rental catalog service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    buildAttributeFilterConditions.mockResolvedValue([
      {
        attributeValues: {
          some: {
            categoryAttributeId: '66666666-6666-4666-8666-666666666666',
            normalizedNumber: { gte: 20 }
          }
        }
      }
    ]);
    prisma.asset.count.mockResolvedValue(0);
    prisma.assetAvailability.groupBy.mockResolvedValue([]);
    prisma.assetAvailability.count.mockResolvedValue(0);
    prisma.asset.groupBy.mockResolvedValue([]);
  });

  it('includes windows opened before the requested date when they still have remaining availability', async () => {
    const startFrom = new Date('2099-11-10T00:00:00Z');
    const startTo = new Date('2099-11-13T00:00:00Z');
    await rentalCatalogService.list({ userId: buyerId, roles: ['BUYER'] }, { startFrom, startTo });
    const where = prisma.assetAvailability.groupBy.mock.calls[0][0].where;
    expect(where.endAt).toEqual({ gt: startFrom });
    expect(where.startAt).toEqual({ lte: startTo });
  });

  it('excludes elapsed windows using their end time rather than their opening time', async () => {
    await rentalCatalogService.list({ userId: buyerId, roles: ['BUYER'] }, {});
    const where = prisma.assetAvailability.groupBy.mock.calls[0][0].where;
    expect(where.endAt.gt).toBeInstanceOf(Date);
    expect(where.startAt).toBeUndefined();
  });

  it('returns no matches when the entire requested search window is in the past', async () => {
    await rentalCatalogService.list(
      { userId: buyerId, roles: ['BUYER'] },
      { startTo: new Date('2000-01-01T00:00:00Z') }
    );
    expect(prisma.assetAvailability.groupBy.mock.calls[0][0].where.id).toEqual({ in: [] });
  });

  it('paginates listings by minimum price and preserves database order', async () => {
    prisma.asset.count.mockResolvedValueOnce(8).mockResolvedValueOnce(7);
    prisma.assetAvailability.groupBy.mockResolvedValue([
      { assetId: firstAssetId, _min: { startAt: new Date(), priceAmount: 500000 } },
      { assetId: secondAssetId, _min: { startAt: new Date(), priceAmount: 750000 } }
    ]);
    prisma.assetAvailability.count.mockResolvedValue(14);
    prisma.asset.groupBy
      .mockResolvedValueOnce([{ baseLocation: 'Jakarta' }, { baseLocation: 'Tangerang' }])
      .mockResolvedValueOnce([{ categoryId, _count: { _all: 8 } }]);
    prisma.asset.findMany.mockResolvedValue([
      createAsset(secondAssetId, 'Listing kedua', 750000),
      createAsset(firstAssetId, 'Listing pertama', 500000)
    ]);

    const result = await rentalCatalogService.list(
      { userId: buyerId, roles: ['BUYER'] },
      {
        q: 'meeting',
        categoryId,
        attributeFilters: [
          {
            categoryAttributeId: '66666666-6666-4666-8666-666666666666',
            min: 20
          }
        ],
        maxPrice: 1000000,
        sort: 'PRICE_ASC',
        page: 2,
        limit: 2
      }
    );

    expect(prisma.assetAvailability.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ _min: { priceAmount: 'asc' } }, { assetId: 'asc' }],
        skip: 2,
        take: 2
      })
    );
    expect(result.items.map((item) => item.asset.id)).toEqual([firstAssetId, secondAssetId]);
    expect(result.meta).toEqual({ page: 2, limit: 2, total: 8, totalPages: 4 });
    expect(result.facets).toEqual({
      availableSlotCount: 14,
      verifiedListingCount: 7,
      locationCount: 2,
      categoryCounts: { [categoryId]: 8 }
    });
  });
});
