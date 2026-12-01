const { updateMarketplaceConfigSchema } = require('../marketplace-config.validation');

describe('Marketplace currency boundary', () => {
  it.each(['123', '!!!', 'US1'])('rejects a nonalphabetic currency %s', (defaultCurrency) => {
    expect(updateMarketplaceConfigSchema.safeParse({ defaultCurrency }).success).toBe(false);
  });
  it('normalizes three-letter currency codes', () => {
    expect(updateMarketplaceConfigSchema.parse({ defaultCurrency: ' idr ' }).defaultCurrency).toBe('IDR');
  });
});
