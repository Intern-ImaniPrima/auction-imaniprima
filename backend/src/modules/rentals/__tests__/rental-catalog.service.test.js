jest.mock('../../marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({ sellerKybRequired: false })
}));

jest.mock('../../../config/prisma', () => ({
  inventoryMaintenance: { findMany: jest.fn().mockResolvedValue([]) },
  asset: {
    count: jest.fn(),
    findMany: jest.fn(),
    groupBy: jest.fn()
  },
  assetAvailability: {
    findMany: jest.fn().mockResolvedValue([]),
    count: jest.fn(),
    groupBy: jest.fn()
  }
}));

jest.mock('../../assets/listing-attribute-filter.service', () => ({
  buildAttributeFilterConditions: jest.fn()
}));

const prisma = require('../../../config/prisma');
const { buildAttributeFilterConditions } = require('../../assets/listing-attribute-filter.service');
const configService = require('../../marketplace-config/marketplace-config.service');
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
    configService.ensureConfig.mockResolvedValue({ sellerKybRequired: false });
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
      categoryCounts: { [categoryId]: 8 },
      provinceCounts: {},
      listingPrices: [500000, 750000]
    });
  });

  it.each([false, true])(
    'excludes only the selected category from category counts (required KYB: %s)',
    async (sellerKybRequired) => {
      configService.ensureConfig.mockResolvedValue({ sellerKybRequired });
      const query = Object.freeze({
        categoryId,
        q: 'meeting',
        attributeFilters: [{ categoryAttributeId: '66666666-6666-4666-8666-666666666666', min: 20 }],
        minPrice: 100000,
        maxPrice: 1000000,
        startFrom: new Date('2099-11-10T00:00:00Z'),
        startTo: new Date('2099-11-13T00:00:00Z'),
        page: 2,
        limit: 2
      });

      await rentalCatalogService.list({ userId: buyerId, roles: ['BUYER'] }, query);

      const eligibleWhere = prisma.asset.count.mock.calls[0][0].where;
      const categoryWhere = prisma.asset.groupBy.mock.calls.find(([args]) => args.by[0] === 'categoryId')[0]
        .where;
      const expectedCategoryWhere = { ...eligibleWhere };
      delete expectedCategoryWhere.categoryId;
      expect(categoryWhere).toEqual(expectedCategoryWhere);
      expect(categoryWhere).not.toHaveProperty('categoryId');
      expect(categoryWhere).toMatchObject({
        status: 'ACTIVE',
        category: { is: { status: 'ACTIVE' } },
        ownerId: { not: buyerId },
        owner: {
          is: {
            status: 'ACTIVE',
            ...(sellerKybRequired ? { verificationStatus: 'VERIFIED' } : {})
          }
        },
        AND: await buildAttributeFilterConditions.mock.results[0].value,
        OR: expect.arrayContaining([{ name: { contains: 'meeting', mode: 'insensitive' } }]),
        availabilities: {
          some: {
            status: 'AVAILABLE',
            endAt: { gt: query.startFrom },
            startAt: { lte: query.startTo },
            priceAmount: { gt: 0, gte: 100000, lte: 1000000 }
          }
        }
      });
      expect(categoryWhere.owner.is).toEqual({
        status: 'ACTIVE',
        ...(sellerKybRequired ? { verificationStatus: 'VERIFIED' } : {})
      });
      expect(eligibleWhere.categoryId).toBe(categoryId);
      expect(prisma.asset.count.mock.calls[1][0].where.categoryId).toBe(categoryId);
      expect(prisma.assetAvailability.groupBy.mock.calls[0][0].where.asset.categoryId).toBe(categoryId);
      expect(prisma.assetAvailability.count.mock.calls[0][0].where.asset.categoryId).toBe(categoryId);
      expect(
        prisma.asset.groupBy.mock.calls.find(([args]) => args.by[0] === 'baseLocation')[0].where.categoryId
      ).toBe(categoryId);
      expect(query.categoryId).toBe(categoryId);
    }
  );

  it('keeps alternative category counts when the selected category has no matching listings', async () => {
    const otherCategoryId = '77777777-7777-4777-8777-777777777777';
    prisma.asset.groupBy.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { categoryId: otherCategoryId, _count: { _all: 3 } },
      { categoryId: null, _count: { _all: 1 } }
    ]);

    const result = await rentalCatalogService.list({ userId: buyerId, roles: ['BUYER'] }, { categoryId });

    expect(result.items).toEqual([]);
    expect(result.meta.total).toBe(0);
    expect(result.facets.categoryCounts).toEqual({ [otherCategoryId]: 3 });
    const categoryWhere = prisma.asset.groupBy.mock.calls[1][0].where;
    expect(categoryWhere).not.toHaveProperty('categoryId');
    expect(prisma.asset.count.mock.calls[0][0].where.categoryId).toBe(categoryId);
    // Only the province facet reads listings; no page of listings is loaded.
    expect(prisma.asset.findMany.mock.calls.every(([args]) => args.select?.metadata)).toBe(true);
  });

  it('returns every matching listing price for the histogram without the price choice', async () => {
    prisma.assetAvailability.groupBy.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { assetId: firstAssetId, _min: { priceAmount: '150000' } },
      { assetId: secondAssetId, _min: { priceAmount: '425000.50' } }
    ]);

    const result = await rentalCatalogService.list(
      { userId: buyerId, roles: ['BUYER'] },
      { minPrice: 200000, maxPrice: 300000 }
    );

    const histogramWhere = prisma.assetAvailability.groupBy.mock.calls[1][0].where;
    expect(histogramWhere.priceAmount).toEqual({ gt: 0 });
    expect(prisma.assetAvailability.groupBy.mock.calls[0][0].where.priceAmount).toMatchObject({
      gte: 200000,
      lte: 300000
    });
    expect(result.facets.listingPrices).toEqual([150000, 425000.5]);
  });

  it('filters by province and counts provinces without the province choice itself', async () => {
    prisma.asset.findMany.mockResolvedValue([
      { metadata: { address: { provinceCode: '64' } } },
      { metadata: { address: { provinceCode: '64' } } },
      { metadata: { address: { provinceCode: '61' } } },
      { metadata: null }
    ]);

    const result = await rentalCatalogService.list(
      { userId: buyerId, roles: ['BUYER'] },
      { provinceCodes: ['64', '61'] }
    );

    const resultWhere = prisma.asset.count.mock.calls[0][0].where;
    expect(resultWhere.AND).toContainEqual({
      OR: [
        { metadata: { path: ['address', 'provinceCode'], equals: '64' } },
        { metadata: { path: ['address', 'provinceCode'], equals: '61' } }
      ]
    });
    const facetWhere = prisma.asset.findMany.mock.calls.find(([args]) => args.select?.metadata)[0].where;
    expect(JSON.stringify(facetWhere)).not.toContain('provinceCode');
    expect(result.facets.provinceCounts).toEqual({ 64: 2, 61: 1 });
  });

  it('uses the same eligibility filters for category counts when no category is selected', async () => {
    await rentalCatalogService.list({ userId: buyerId, roles: ['BUYER'] }, { q: 'meeting' });

    const eligibleWhere = prisma.asset.count.mock.calls[0][0].where;
    const categoryWhere = prisma.asset.groupBy.mock.calls.find(([args]) => args.by[0] === 'categoryId')[0]
      .where;
    expect(categoryWhere).toEqual(eligibleWhere);
    expect(categoryWhere).not.toHaveProperty('categoryId');
  });
});
