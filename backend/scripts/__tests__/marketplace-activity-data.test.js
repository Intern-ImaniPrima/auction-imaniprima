const { buildActivityPlan, BATCH } = require('../marketplace-activity-data');
const { inspectOld } = require('../replace-demo-marketplace');
const { renderIndex } = require('../verify-marketplace-activity');
const { createAssetSchema } = require('../../src/modules/assets/asset.validation');
const { registerSchema } = require('../../src/modules/auth/auth.validation');
const { assertOperatingRange } = require('../../src/modules/availabilities/operating-hours');

const plan = buildActivityPlan(new Date('2026-10-20T02:00:00Z'));

describe('Active marketplace demonstration plan', () => {
  it('exports only public catalogue/activity fields, never private credentials or baseline records', () => {
    const guide = renderIndex({
      listings: [],
      requests: [],
      bookings: [],
      password: 'DO_NOT_EXPORT_SECRET',
      baseline: { digest: 'DO_NOT_EXPORT_BASELINE' },
      tokens: { accessToken: 'DO_NOT_EXPORT_TOKEN' }
    });
    expect(guide).not.toContain('DO_NOT_EXPORT');
    expect(guide).toContain('Indeks Aktivitas Marketplace');
  });

  it('renders actual hour/day prices and protected receipt routes without broken table delimiters', () => {
    const guide = renderIndex({
      listings: [
        {
          name: 'Ruang | Arunika',
          url: 'http://127.0.0.1:4300/rentals/demo',
          seller: 'seller@demo.local',
          rate: 150000,
          unit: 'hour'
        }
      ],
      requests: [],
      bookings: [
        {
          id: 'rental-demo',
          listing: 'Ruang | Arunika',
          buyer: 'buyer@demo.local',
          seller: 'seller@demo.local',
          startAt: '2026-11-01T02:00:00Z',
          endAt: '2026-11-01T05:00:00Z',
          amount: 450000,
          receiptNumber: 'SIM-DEMO'
        }
      ]
    });
    expect(guide).toContain('Ruang - Arunika');
    expect(guide).toContain('Rp 150.000/jam');
    expect(guide).toContain('/orders/rentals/rental-demo/receipt');
    expect(guide).toContain('WIB');
  });

  it('uses distinct Seller/Buyer accounts and realistic activity rather than balance/status fabrication', () => {
    expect(plan.batch).toBe(BATCH);
    expect(plan.sellers).toHaveLength(6);
    expect(plan.buyers).toHaveLength(8);
    expect(plan.listings).toHaveLength(80);
    expect(plan.requests).toHaveLength(40);
    expect(plan.bookings).toHaveLength(24);
    expect(plan.requests.filter((item) => item.winnerIndex !== null)).toHaveLength(16);
    expect(plan.requests.reduce((count, item) => count + item.offers.length, 0)).toBe(56);
    expect(new Set([...plan.sellers, ...plan.buyers].map((item) => item.email)).size).toBe(14);
    for (const buyer of plan.buyers) expect(buyer.role).toBe('BUYER');
    for (const seller of plan.sellers) expect(seller.role).toBe('VENDOR');
  });

  it.each([...plan.sellers, ...plan.buyers])('$email: valid registration data', (person) => {
    expect(() => registerSchema.parse({ ...person, password: 'ExampleForValidation!2026' })).not.toThrow();
  });

  it.each(plan.listings)('$key: valid publishable listing, with a real configured owner', (item) => {
    expect(() =>
      createAssetSchema.parse({
        name: item.name,
        description: item.description,
        assetType: 'OTHER',
        baseLocation: 'Senayan',
        defaultPriceAmount: item.rate
      })
    ).not.toThrow();
    expect(plan.sellers[item.sellerIndex]).toBeDefined();
    expect(item.description).toContain('ilustrasi');
  });

  it.each(plan.requests)('$key: plausible, independent competing offers within the total budget', (item) => {
    expect(item.description).not.toMatch(/\b[A-Z]+(?:_[A-Z]+)+\b/);
    const assets = item.offers.map((offer) => plan.listings.find((asset) => asset.key === offer.assetKey));
    expect(new Set(assets.map((asset) => asset.sellerIndex)).size).toBe(item.offers.length);
    for (const [index, offer] of item.offers.entries()) {
      expect(assets[index].group.slug).toBe(item.group.slug);
      expect(assets[index].kind).toBe(item.kind);
      expect(assets[index].capacity).toBeGreaterThanOrEqual(item.capacity);
      expect(offer.amount).toBeGreaterThan(0);
      expect(offer.amount).toBeLessThanOrEqual(item.budget);
    }
    if (item.winnerIndex !== null) expect(item.offers[item.winnerIndex]).toBeDefined();
  });

  it.each(plan.bookings)('$key: correctly priced Buyer subrange, not full supply-window price', (item) => {
    const asset = plan.listings.find((listing) => listing.key === item.assetKey);
    expect(item.amount).toBe(asset.rate * item.units);
    expect(+item.startAt).toBeGreaterThan(Date.parse('2026-10-22T00:00:00Z'));
    expect(+item.endAt).toBeGreaterThan(+item.startAt);
    expect(item.buyerIndex).toBeLessThan(plan.buyers.length);
    if (asset.group.unit === 'hour') {
      const studio = asset.group.slug === 'studio-ruang-kreatif';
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
    for (const request of plan.requests)
      for (const offer of request.offers) {
        if (request.winnerIndex !== null && offer.assetKey === item.assetKey)
          expect(+item.endAt <= +request.startAt || +item.startAt >= +request.endAt).toBe(true);
      }
  });

  it('refuses removing a batch if a listing was used', async () => {
    const client = {
      asset: { findMany: jest.fn().mockResolvedValue([{ media: [], _count: { rentalOrders: 1 } }]) },
      serviceRequest: { findMany: jest.fn().mockResolvedValue([]) }
    };
    await expect(inspectOld(client)).rejects.toThrow('user activity');
  });

  it('refuses removing a batch after a Seller submitted a bid', async () => {
    const client = {
      asset: { findMany: jest.fn().mockResolvedValue([]) },
      serviceRequest: {
        findMany: jest.fn().mockResolvedValue([{ orders: [], auctions: [{ order: null, bids: [{}] }] }])
      }
    };
    await expect(inspectOld(client)).rejects.toThrow('user activity');
  });

  it('refuses an unexpected partial batch rather than widening the delete filter', async () => {
    const client = {
      asset: { findMany: jest.fn().mockResolvedValue([{ media: [], _count: {} }]) },
      serviceRequest: { findMany: jest.fn().mockResolvedValue([]) }
    };
    await expect(inspectOld(client)).rejects.toThrow('Unexpected previous batch size');
  });
});
