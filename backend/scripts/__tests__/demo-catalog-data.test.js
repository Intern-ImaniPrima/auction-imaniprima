const fs = require('node:fs');
const path = require('node:path');
const { BATCH, assertLocalTarget, buildCatalog } = require('../demo-catalog-data');
const { valuesFor } = require('../seed-realistic-catalog');
const { createAssetSchema } = require('../../src/modules/assets/asset.validation');
const {
  createServiceRequestSchema
} = require('../../src/modules/service-requests/service-request.validation');
const { assertOperatingRange } = require('../../src/modules/availabilities/operating-hours');

const now = new Date('2026-10-20T02:00:00Z');
const catalog = buildCatalog(now);

describe('Realistic development catalogue fixture', () => {
  it('has 64 unique listings, 40 unique requests and five additional configurable categories', () => {
    expect(catalog.batch).toBe(BATCH);
    expect(catalog.listings).toHaveLength(64);
    expect(catalog.requests).toHaveLength(40);
    expect(catalog.groups).toHaveLength(8);
    expect(catalog.groups.filter((group) => !group.existing)).toHaveLength(5);
    expect(new Set(catalog.listings.map((item) => item.key)).size).toBe(64);
    expect(new Set(catalog.listings.map((item) => item.name)).size).toBe(64);
    expect(new Set(catalog.requests.map((item) => item.title)).size).toBe(40);
  });

  it.each(catalog.listings)(
    '$key: validates public content and uses an existing, appropriate illustration',
    (item) => {
      expect(() =>
        createAssetSchema.parse({
          name: item.name,
          description: item.description,
          assetType: 'OTHER',
          baseLocation: 'Jakarta',
          defaultPriceAmount: item.rate
        })
      ).not.toThrow();
      expect(item.description.length).toBeGreaterThan(240);
      expect(item.description).toContain('ilustrasi');
      expect(fs.existsSync(path.resolve(__dirname, '../../../frontend/public', `.${item.imageUrl}`))).toBe(
        true
      );
      if (item.group.options) expect(item.group.options).toContain(item.kind);
    }
  );

  it.each(catalog.requests)('$key: future service, credible total budget and complete content', (item) => {
    expect(() =>
      createServiceRequestSchema.parse({
        title: item.title,
        description: item.description,
        requestType: 'OTHER',
        startAt: item.startAt,
        endAt: item.endAt,
        maxBudget: item.budget,
        currency: 'IDR',
        status: 'OPEN'
      })
    ).not.toThrow();
    expect(+item.startAt).toBeGreaterThan(+now + 5 * 86400000);
    expect(+item.endAt).toBeGreaterThan(+item.startAt);
    expect(+item.endAt).toBeLessThan(+now + 120 * 86400000);
    expect(item.budget).toBeGreaterThan(0);
    expect(item.description).toContain('batas total untuk seluruh jadwal');
    expect(item.description).not.toMatch(/\b[A-Z]+(?:_[A-Z]+)+\b/);
    if (item.group.unit === 'hour') {
      const studio = item.group.slug === 'studio-ruang-kreatif';
      expect(() =>
        assertOperatingRange(
          {
            timeZone: 'Asia/Jakarta',
            daysOfWeek: [1, 2, 3, 4, 5, 6],
            opensAt: studio ? '10:00' : '09:00',
            closesAt: studio ? '22:00' : '18:00'
          },
          item.startAt,
          item.endAt
        )
      ).not.toThrow();
    }
  });

  it('uses total interval budgets, not a daily rate or the full publication period', () => {
    expect(catalog.requests[0].budget).toBe(700000);
    expect(catalog.requests[5].budget).toBe(2075000);
    expect(catalog.requests[35].budget).toBe(1025000);
  });

  it('selects actual configured attribute IDs without creating core vertical fields', () => {
    const group = catalog.groups[0];
    const category = {
      attributes: [
        { id: 'kind', label: group.typeLabel, isActive: true },
        { id: 'capacity', label: group.numberLabel, isActive: true },
        { id: 'location', label: 'Location', isActive: true },
        { id: 'disabled', label: 'Facilities', isActive: false }
      ]
    };
    expect(valuesFor(category, group, catalog.listings[0], 'Senayan')).toEqual([
      { categoryAttributeId: 'kind', value: 'MEETING_ROOM' },
      { categoryAttributeId: 'capacity', value: 8 },
      { categoryAttributeId: 'location', value: 'Senayan' }
    ]);
  });

  it.each([
    ['postgresql://user:example@remote.example:5434/auction_imaniprima_dev', 'development'],
    ['postgresql://user:example@localhost:5435/auction_imaniprima_uat', 'development'],
    ['postgresql://user:example@localhost:5434/other', 'development'],
    ['postgresql://user:example@localhost:5434/auction_imaniprima_dev', 'production']
  ])('refuses unintended database %s (%s)', (url, env) => {
    expect(() => assertLocalTarget(url, env)).toThrow('local development');
  });

  it('allows only the intended local development target', () => {
    expect(() =>
      assertLocalTarget('postgresql://user:example@127.0.0.1:5434/auction_imaniprima_dev', 'development')
    ).not.toThrow();
  });
});
