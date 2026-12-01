import { expect, test } from '@playwright/test';

test('catalogue wraps into the filter column after its end without gaps, duplicates or overflow', async ({
  page,
}, info) => {
  const category = {
    id: 'qa-flow',
    name: 'Sewa Truk',
    slug: 'sewa-truk',
    status: 'ACTIVE',
    durationUnit: 'day',
    attributes: [],
  };
  const items = Array.from({ length: 12 }, (_, index) => ({
    asset: {
      id: `truck-${index}`,
      categoryId: category.id,
      category,
      name: `Truk Box CDD ${index + 1} untuk Distribusi Dalam Kota`,
      description: 'Angkutan barang dengan armada terawat dan pengemudi.',
      assetType: 'VEHICLE',
      totalQuantity: 3,
      status: 'ACTIVE',
      owner: { id: 'owner', name: 'Nusantara Angkutan Mandiri', verificationStatus: 'VERIFIED' },
      metadata: { imageUrl: '/images/marketplace/truck-box-canter.jpg' },
      attributeValues: [],
      createdAt: '2026-11-01T00:00:00Z',
    },
    slots: [
      {
        id: `slot-${index}`,
        assetId: `truck-${index}`,
        status: 'AVAILABLE',
        startAt: '2030-01-01T02:00:00Z',
        endAt: '2030-01-31T10:00:00Z',
        priceAmount: 700000 + index * 50000,
        currency: 'IDR',
      },
    ],
  }));
  const envelope = (data: unknown) => ({ success: true, data });
  await page.route('**/api/v1/public/categories?*', (route) =>
    route.fulfill({
      json: envelope({ items: [category], meta: { page: 1, total: 1, totalPages: 1, limit: 100 } }),
    }),
  );
  await page.route('**/api/v1/public/catalog?*', (route) =>
    route.fulfill({
      json: envelope({
        items,
        meta: { page: 1, total: 12, totalPages: 1, limit: 12 },
        facets: {
          availableSlotCount: 12,
          verifiedListingCount: 12,
          locationCount: 1,
          categoryCounts: { 'qa-flow': 12 },
          listingPrices: items.map((i) => i.slots[0].priceAmount),
        },
      }),
    }),
  );
  await page.goto('/rentals');
  const cards = page.locator('.listing-grid app-rental-listing-card');
  await expect(cards).toHaveCount(12);
  await page.evaluate(() => document.fonts.ready);
  const metrics = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('.listing-grid app-rental-listing-card')].map(
      (node) => {
        const box = node.getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height };
      },
    );
    const rail = document.querySelector('.filter-rail')!.getBoundingClientRect();
    return {
      boxes,
      rail: { x: rail.x, bottom: rail.bottom },
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      width: innerWidth,
    };
  });
  expect(metrics.overflow).toBe(false);
  if (metrics.width >= 1200) {
    const below = metrics.boxes.filter((box) => box.y >= metrics.rail.bottom - 1);
    expect(below.length).toBeGreaterThanOrEqual(4);
    const first = below[0];
    const row = below.filter((box) => Math.abs(box.y - first.y) < 2);
    expect(row).toHaveLength(4);
    expect(Math.abs(row[0].x - metrics.rail.x)).toBeLessThan(2);
    const initial = metrics.boxes.filter((box) => Math.abs(box.y - metrics.boxes[0].y) < 2);
    expect(initial).toHaveLength(3);
    expect(initial[0].x).toBeGreaterThan(metrics.rail.x + 200);
    for (const a of metrics.boxes)
      for (const b of metrics.boxes) {
        if (a === b) continue;
        expect(
          a.x + a.width <= b.x + 1 ||
            b.x + b.width <= a.x + 1 ||
            a.y + a.height <= b.y + 1 ||
            b.y + b.height <= a.y + 1,
        ).toBe(true);
      }
    await cards.nth(6).scrollIntoViewIfNeeded();
  } else {
    expect(metrics.boxes.filter((box) => Math.abs(box.y - metrics.boxes[0].y) < 2)).toHaveLength(2);
    await page.getByRole('button', { name: /^Filter/ }).click();
    await expect(page.locator('.filter-rail')).toBeVisible();
    await page.getByRole('button', { name: /^Filter/ }).click();
    await expect(page.locator('.filter-rail')).not.toBeVisible();
  }
  await page.screenshot({ path: info.outputPath('catalogue-flow.png') });
});
