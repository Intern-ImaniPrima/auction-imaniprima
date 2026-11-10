const categories = require('../../modules/categories/category.validation');
const assets = require('../../modules/assets/asset.validation');
const availabilities = require('../../modules/availabilities/availability.validation');
const requests = require('../../modules/service-requests/service-request.validation');
const marketplace = require('../../modules/marketplace-config/marketplace-config.validation');
const users = require('../../modules/users/user.validation');
const inventory = require('../../modules/inventory-pools/inventory-pool.validation');
const tracking = require('../../modules/tracking/tracking.validation');

const patches = [
  ['category', categories.updateCategorySchema, { name: 'Nama baru' }],
  ['category attribute', categories.updateCategoryAttributeSchema, { label: 'Label baru' }],
  ['listing', assets.updateAssetSchema, { description: 'Deskripsi baru' }],
  ['availability', availabilities.updateAvailabilitySchema, { notes: 'Catatan baru' }],
  ['service request', requests.updateServiceRequestSchema, { description: 'Deskripsi baru' }],
  ['marketplace policy', marketplace.updateMarketplaceConfigSchema, { sellerKybRequired: false }],
  ['own profile', users.updateMeSchema, { name: 'Nama baru' }],
  ['inventory pool', inventory.updateSchema, { name: 'Stok baru' }],
  ['tracking unit', tracking.updateTrackingUnit, { paused: false }]
];

describe.each(patches)('%s PATCH boundary', (_name, schema, payload) => {
  it('preserves exactly the supplied fields without applying create defaults', () => {
    expect(schema.parse(payload)).toEqual(payload);
  });

  it('rejects an empty patch', () => {
    expect(schema.safeParse({}).success).toBe(false);
  });

  it('does not pass ownership or account roles through to the update service', () => {
    const result = schema.safeParse({ ...payload, ownerId: 'another-user', roles: ['ADMIN'] });
    if (result.success) expect(result.data).toEqual(payload);
    else expect(result.error.issues).toEqual(expect.arrayContaining([expect.any(Object)]));
    expect(schema.safeParse({ ownerId: 'another-user', roles: ['ADMIN'] }).success).toBe(false);
  });
});

describe('explicit PATCH values', () => {
  it.each([
    ['category unit', categories.updateCategorySchema, { durationUnit: 'hour' }],
    ['category tracking', categories.updateCategorySchema, { trackingEnabled: false }],
    ['attribute flags', categories.updateCategoryAttributeSchema, { isRequired: false, isFilterable: false }],
    ['attribute options', categories.updateCategoryAttributeSchema, { options: null }],
    ['phone', users.updateMeSchema, { phone: null }],
    ['operating hours', availabilities.updateAvailabilitySchema, { operatingHours: null }],
    ['KYC threshold', marketplace.updateMarketplaceConfigSchema, { buyerKycThresholdAmount: null }]
  ])('keeps an explicitly supplied %s', (_name, schema, payload) => {
    expect(schema.parse(payload)).toEqual(payload);
  });
});
