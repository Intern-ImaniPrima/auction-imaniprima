jest.mock('../../../config/prisma', () => ({
  asset: { findMany: jest.fn() },
  auction: { findMany: jest.fn() }
}));

const { AVAILABILITY_STATUSES } = require('../../../constants/assets');
const {
  assetMatchesRequest,
  buildAuctionWhere,
  sortOpportunities
} = require('../seller-opportunity.service');

const attributeId = '11111111-1111-4111-8111-111111111111';

function requestFixture() {
  return {
    categoryId: 'category-1',
    requestType: 'OTHER',
    startAt: new Date('2030-01-10T09:00:00.000Z'),
    endAt: new Date('2030-01-10T17:00:00.000Z'),
    requestedAttributeValues: [
      {
        categoryAttributeId: attributeId,
        value: 50,
        normalizedNumber: 50,
        categoryAttribute: { attributeType: { valueType: 'NUMBER' } }
      }
    ]
  };
}

function assetFixture() {
  return {
    categoryId: 'category-1',
    assetType: 'OTHER',
    attributeValues: [
      {
        categoryAttributeId: attributeId,
        value: 80,
        normalizedNumber: 80
      }
    ],
    availabilities: [
      {
        status: AVAILABILITY_STATUSES.AVAILABLE,
        startAt: new Date('2030-01-10T08:00:00.000Z'),
        endAt: new Date('2030-01-10T18:00:00.000Z')
      }
    ]
  };
}

describe('Seller opportunity service', () => {
  it('matches category, dynamic attributes, and the complete requested schedule', () => {
    expect(assetMatchesRequest(assetFixture(), requestFixture())).toBe(true);
  });

  it('keeps same-category opportunities accessible despite different specs or unpublished time', () => {
    const asset = assetFixture();
    asset.attributeValues[0].normalizedNumber = 25;
    expect(assetMatchesRequest(asset, requestFixture())).toBe(true);

    asset.attributeValues[0].normalizedNumber = 80;
    asset.availabilities[0].endAt = new Date('2030-01-10T12:00:00.000Z');
    expect(assetMatchesRequest(asset, requestFixture())).toBe(true);
    asset.categoryId = 'different-category';
    expect(assetMatchesRequest(asset, requestFixture())).toBe(false);
  });

  it('builds generic opportunity search across auction and request fields', () => {
    const now = new Date('2030-01-01T10:00:00Z');
    const where = buildAuctionWhere({ q: 'jakarta', categoryId: 'category-1' }, now);

    expect(where).toEqual(
      expect.objectContaining({
        auctionType: 'REVERSE',
        status: 'OPEN',
        startAt: { lte: now },
        endAt: { gt: now },
        serviceRequest: { is: { categoryId: 'category-1' } },
        OR: expect.arrayContaining([
          { title: { contains: 'jakarta', mode: 'insensitive' } },
          {
            serviceRequest: {
              is: { originLocation: { contains: 'jakarta', mode: 'insensitive' } }
            }
          }
        ])
      })
    );
  });

  it('sorts opportunities by budget or deadline', () => {
    const opportunities = [
      {
        auction: {
          startingPrice: 100,
          endAt: new Date('2030-01-03T00:00:00.000Z'),
          createdAt: new Date('2030-01-01T00:00:00.000Z')
        }
      },
      {
        auction: {
          startingPrice: 300,
          endAt: new Date('2030-01-02T00:00:00.000Z'),
          createdAt: new Date('2030-01-02T00:00:00.000Z')
        }
      }
    ];

    expect(sortOpportunities(opportunities, 'BUDGET_DESC')[0].auction.startingPrice).toBe(300);
    expect(sortOpportunities(opportunities, 'DEADLINE_ASC')[0].auction.startingPrice).toBe(300);
  });
});
