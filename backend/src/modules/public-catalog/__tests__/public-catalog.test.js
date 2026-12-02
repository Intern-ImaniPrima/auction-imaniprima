jest.mock('../../rentals/rental-catalog.service', () => ({ list: jest.fn() }));
jest.mock('../public-catalog.service', () => ({
  list: jest.fn(),
  categories: jest.fn(),
  detail: jest.fn(),
  calendar: jest.fn(),
  auctions: jest.fn(),
  auctionDetail: jest.fn()
}));
const request = require('supertest');
const app = require('../../../app');
const service = require('../public-catalog.service');
const { serializePublicListing } = require('../public-catalog.serializer');

describe('Public browsing boundary', () => {
  beforeEach(() => jest.clearAllMocks());
  test('passes public category pagination and rejects excessive pages/limits', async () => {
    service.categories.mockResolvedValue({ items: [], meta: { page: 2, total: 101 } });
    expect((await request(app).get('/api/v1/public/categories?page=2&limit=100')).status).toBe(200);
    expect(service.categories).toHaveBeenCalledWith({ page: 2, limit: 100 });
    expect((await request(app).get('/api/v1/public/categories?limit=101')).status).toBe(400);
    expect((await request(app).get('/api/v1/public/categories?page=10001')).status).toBe(400);
  });
  test('serves discovery without a token but retains authentication on private endpoints', async () => {
    service.list.mockResolvedValue({ items: [], meta: { page: 1, total: 0 }, facets: {} });
    service.categories.mockResolvedValue({ items: [], meta: { page: 1, total: 0 } });
    expect((await request(app).get('/api/v1/public/catalog?limit=24')).status).toBe(200);
    expect((await request(app).get('/api/v1/public/categories')).status).toBe(200);
    for (const path of [
      '/rentals/catalog',
      '/orders/me',
      '/wallet/me',
      '/tracking/catalog',
      '/assets',
      '/categories'
    ])
      expect((await request(app).get('/api/v1' + path)).status).toBe(401);
    expect((await request(app).post('/api/v1/rentals').send({})).status).toBe(401);
  });
  test('rejects invalid/unbounded public query inputs before database work', async () => {
    expect((await request(app).get('/api/v1/public/catalog?limit=100000')).status).toBe(400);
    expect(service.list).not.toHaveBeenCalled();
  });
  test('validates public detail identifiers and keeps all transaction endpoints authenticated', async () => {
    expect((await request(app).get('/api/v1/public/listings/not-a-uuid')).status).toBe(400);
    expect((await request(app).get('/api/v1/public/auctions/not-a-uuid')).status).toBe(400);
    expect((await request(app).get('/api/v1/public/auctions?limit=1000')).status).toBe(400);
    for (const path of ['/bids', '/service-requests', '/rentals', '/auctions']) {
      expect(
        (
          await request(app)
            .post('/api/v1' + path)
            .send({})
        ).status
      ).toBe(401);
    }
  });
  test('never serializes private addresses, reviews, contact details, reservation or custom metadata', () => {
    const data = serializePublicListing({
      asset: {
        id: 'asset',
        name: 'Published truck',
        status: 'ACTIVE',
        baseLocation: 'PRIVATE STREET',
        mapPoint: { latitude: -6.1754024, longitude: 106.8271692 },
        mapPointPrecision: 'EXACT',
        reviewNote: 'INTERNAL REVIEW',
        metadata: {
          address: {
            provinceCode: '31',
            province: 'DKI Jakarta',
            regencyCode: '31.71',
            regency: 'Jakarta Pusat',
            villageCode: '31.71.01.1001',
            street: 'PRIVATE STREET'
          },
          secret: 'TOKEN',
          imageUrl: '/images/truck.jpg'
        },
        owner: {
          id: 'seller',
          name: 'Public company',
          verificationStatus: 'VERIFIED',
          email: 'PRIVATE EMAIL',
          phone: 'PRIVATE PHONE'
        },
        media: [
          { id: 'photo', url: '/uploads/listings/photo.webp', originalName: 'PRIVATE FILENAME', sortOrder: 0 }
        ],
        attributeValues: [{ value: 'PRIVATE SPEC' }]
      },
      slots: [
        { id: 'open', status: 'AVAILABLE', priceAmount: 100000, notes: 'PRIVATE NOTE' },
        { id: 'reservation', status: 'RESERVED', rentalOrderId: 'PRIVATE ORDER' }
      ]
    });
    const text = JSON.stringify(data);
    for (const secret of [
      'PRIVATE STREET',
      'PRIVATE EMAIL',
      'PRIVATE PHONE',
      'PRIVATE FILENAME',
      'PRIVATE SPEC',
      'PRIVATE NOTE',
      'PRIVATE ORDER',
      'INTERNAL REVIEW',
      'TOKEN',
      'villageCode'
    ])
      expect(text).not.toContain(secret);
    expect(data.asset.mapPointPrecision).toBe('APPROXIMATE');
    expect(data.asset.mapPoint.latitude).toBe(-6.18);
    expect(data.asset.baseLocation).toBe('Jakarta Pusat');
    expect(data.slots).toHaveLength(1);
    expect(data.asset.metadata.imageUrl).toBe('/images/truck.jpg');
  });

  test('serializes safe public attributes in catalog cards while stripping LOCATION and inactive slots', () => {
    const data = serializePublicListing({
      asset: {
        id: 'asset-2',
        name: 'Genset 150 kVA',
        status: 'ACTIVE',
        attributeValues: [
          {
            id: 'av-1',
            categoryAttributeId: 'attr-1',
            value: 150,
            categoryAttribute: {
              id: 'attr-1',
              label: 'Kapasitas Daya (kVA)',
              sortOrder: 1,
              isActive: true,
              attributeType: { code: 'NUMERIC_SPEC', valueType: 'NUMBER' }
            }
          },
          {
            id: 'av-loc',
            categoryAttributeId: 'attr-loc',
            value: 'Jl. Rahasia No. 1',
            categoryAttribute: {
              id: 'attr-loc',
              label: 'Lokasi',
              sortOrder: 2,
              isActive: true,
              attributeType: { code: 'LOCATION', valueType: 'LOCATION' }
            }
          },
          {
            id: 'av-old',
            categoryAttributeId: 'attr-old',
            value: 'Arsip Lama',
            categoryAttribute: {
              id: 'attr-old',
              label: 'Atribut Nonaktif',
              sortOrder: 3,
              isActive: false,
              attributeType: { code: 'TEXT_SPEC', valueType: 'TEXT' }
            }
          }
        ]
      },
      slots: []
    });

    expect(data.asset.attributeValues).toHaveLength(1);
    expect(data.asset.attributeValues[0].categoryAttribute.label).toBe('Kapasitas Daya (kVA)');
    expect(data.asset.attributeValues[0].value).toBe(150);
  });

  test('does not query redacted baseLocation, serviceArea, or LOCATION attributes for unauthenticated catalog searches', async () => {
    const realCatalog = jest.requireActual('../../rentals/rental-catalog.service');
    const prisma = require('../../../config/prisma');
    const configService = require('../../marketplace-config/marketplace-config.service');

    jest.spyOn(configService, 'ensureConfig').mockResolvedValue({
      listingApprovalRequired: false,
      sellerKybRequired: false
    });
    jest.spyOn(prisma.categoryAttribute, 'findMany').mockResolvedValue([
      {
        id: 'loc-attr',
        categoryId: 'cat-1',
        label: 'Lokasi Gudang',
        isFilterable: true,
        attributeType: { code: 'LOCATION', valueType: 'LOCATION' }
      }
    ]);
    const assetCountSpy = jest.spyOn(prisma.asset, 'count').mockResolvedValue(0);
    jest.spyOn(prisma.assetAvailability, 'groupBy').mockResolvedValue([]);
    jest.spyOn(prisma.assetAvailability, 'count').mockResolvedValue(0);
    jest.spyOn(prisma.asset, 'groupBy').mockResolvedValue([]);
    jest.spyOn(prisma.asset, 'findMany').mockResolvedValue([]);

    await realCatalog.list(null, {
      q: 'Menteng',
      categoryId: 'cat-1',
      attributeFilters: [{ categoryAttributeId: 'loc-attr', value: 'Sudirman' }],
      page: 1,
      limit: 6
    });

    const whereArg = assetCountSpy.mock.calls[0][0].where;
    expect(JSON.stringify(whereArg)).not.toContain('baseLocation');
    expect(JSON.stringify(whereArg)).not.toContain('serviceArea');
    expect(whereArg.AND).toBeUndefined();
  });
});
