const {
  assertListingCategoryPricing,
  updateCategoryWithPricingGuard
} = require('../pricing-unit-guard.service');
let tx;
beforeEach(() => {
  tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    category: {
      findUnique: jest.fn().mockResolvedValue({ durationUnit: 'hour' }),
      update: jest.fn(),
      findMany: jest.fn().mockResolvedValue([
        { id: 'old', durationUnit: 'hour', status: 'ACTIVE' },
        { id: 'new', durationUnit: 'day', status: 'ACTIVE' }
      ])
    },
    asset: {
      count: jest.fn().mockResolvedValue(1),
      findUnique: jest.fn().mockResolvedValue({ id: 'asset', categoryId: 'old', metadata: {} })
    },
    assetAvailability: { count: jest.fn().mockResolvedValue(1) }
  };
});
it('rejects changing duration units already used by listings', async () => {
  await expect(updateCategoryWithPricingGuard(tx, 'old', { durationUnit: 'day' }, {})).rejects.toMatchObject({
    statusCode: 409
  });
  expect(tx.category.update).not.toHaveBeenCalled();
});
it('allows an unchanged unit even if in use', async () => {
  await updateCategoryWithPricingGuard(tx, 'old', { durationUnit: 'hour' }, {});
  expect(tx.category.update).toHaveBeenCalledTimes(1);
});
it('allows unit changes for an unused category', async () => {
  tx.asset.count.mockResolvedValue(0);
  await updateCategoryWithPricingGuard(tx, 'old', { durationUnit: 'day' }, {});
  expect(tx.category.update).toHaveBeenCalledTimes(1);
});
it('rejects changing listing units with historical availability', async () => {
  await expect(assertListingCategoryPricing(tx, { id: 'asset' }, 'new')).rejects.toMatchObject({
    statusCode: 409
  });
});
it('rejects changing listing units with only a base rate', async () => {
  tx.asset.findUnique.mockResolvedValue({
    categoryId: 'old',
    metadata: { rentalPricing: { unitPriceAmount: 100000 } }
  });
  tx.assetAvailability.count.mockResolvedValue(0);
  await expect(assertListingCategoryPricing(tx, { id: 'asset' }, 'new')).rejects.toMatchObject({
    statusCode: 409
  });
});
it('allows an unpriced listing to move to another unit', async () => {
  tx.assetAvailability.count.mockResolvedValue(0);
  await expect(assertListingCategoryPricing(tx, { id: 'asset' }, 'new')).resolves.toBeUndefined();
});
