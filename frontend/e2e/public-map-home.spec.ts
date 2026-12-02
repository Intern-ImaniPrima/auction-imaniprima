import { expect, test } from '@playwright/test';

test('guest opens map first, can browse home and must authenticate for transactions', async ({
  page,
  baseURL,
}, info) => {
  const privateCalls: string[] = [];
  const bookings: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/v1/rentals')) bookings.push(r.url());
    if (/\/api\/v1\/(wallet|tracking|orders|rentals\/me|notifications|chat)(\/|\?)/.test(r.url()))
      privateCalls.push(new URL(r.url()).pathname);
  });
  await page.goto('/');
  await expect(page).toHaveURL(/\/peta$/);
  await expect(page.getByRole('heading', { name: 'Peta produk', exact: true })).toBeAttached();
  await expect(page.locator('app-listing-map canvas').first()).toBeVisible();
  await expect(page.locator('app-listing-map .loading')).toHaveCount(0);
  await expect(page.locator('.wallet-summary')).toHaveCount(0);
  await expect(page.locator('.marketplace-identity')).toHaveCount(0);
  await expect(page.locator('.marketplace-nav')).toHaveCount(0);
  await expect(page.locator('app-listing-map .map-error')).toHaveCount(0);
  const apiOrigin =
    baseURL === 'http://localhost:4300'
      ? 'http://localhost:3200'
      : baseURL || 'http://localhost:3200';
  const catalog = await page.request.get(`${apiOrigin}/api/v1/public/catalog?limit=1`);
  expect(catalog.status()).toBe(200);
  const data = (await catalog.json()).data;
  expect(data.meta.total).toBeGreaterThan(0);
  expect(data.items[0].asset.metadata?.address || {}).not.toHaveProperty('street');
  expect(data.items[0].asset.owner).not.toHaveProperty('email');
  await page.screenshot({ path: info.outputPath('01-public-map.png') });
  await page.goto('/beranda');
  await expect(page.locator('.marketplace-nav a').nth(0)).toHaveText('Peta');
  await expect(page.locator('.marketplace-nav a').nth(1)).toHaveText('Beranda');
  await expect(page.getByRole('heading', { name: 'Beranda', exact: true })).toBeAttached();
  await expect(page.locator('app-rental-listing-card').first()).toBeVisible();
  expect(privateCalls).toEqual([]);
  const widths = await page.evaluate(() => ({
    viewport: innerWidth,
    document: document.documentElement.scrollWidth,
  }));
  expect(widths.document).toBeLessThanOrEqual(widths.viewport + 1);
  await page.screenshot({ path: info.outputPath('02-public-home.png') });
  await expect(page.locator('.header-request-link')).toHaveCount(0);
  await page.locator('a[href="/buyer/requests/new"]').first().click();
  await expect(page).toHaveURL(/\/auth\?returnUrl=/);
  expect(new URL(page.url()).searchParams.get('returnUrl')).toBe('/buyer/requests/new');
  await page.goto('/rentals');
  await expect(page.getByRole('heading', { name: 'Sewa langsung', exact: true })).toBeVisible();
  await expect(page.locator('app-rental-listing-card').first()).toBeVisible();
  await page.screenshot({ path: info.outputPath('03-public-catalog.png') });
  const card = page.locator('app-rental-listing-card .listing-title a').first();
  const target = await card.getAttribute('href');
  await card.click();
  await expect(page).toHaveURL(target || '/rentals');
  await expect(page.locator('.rental-detail-page h1, main h1').first()).toBeVisible();
  await expect(page.locator('button.submit-button')).toBeEnabled();
  const selectedInputs = page.locator('.booking-range-fields input, .booking-range-fields select');
  const selection = await selectedInputs.evaluateAll((elements) =>
    elements.map((element) => (element as HTMLInputElement).value),
  );
  expect(privateCalls).toEqual([]);
  await page.screenshot({ path: info.outputPath('04-public-product-detail.png'), fullPage: true });
  await page.locator('button.submit-button').click();
  await expect(page).toHaveURL(/\/auth\?returnUrl=/);
  expect(new URL(page.url()).searchParams.get('returnUrl')).toContain(target);
  expect(bookings).toEqual([]);
  await page.getByLabel('Email', { exact: true }).fill('buyer1@imaniprima.local');
  await page.getByLabel('Password', { exact: true }).fill('ImaniPrima@2026');
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/rentals\/[^?]+\?slot=/);
  await expect
    .poll(() =>
      selectedInputs.evaluateAll((elements) =>
        elements.map((element) => (element as HTMLInputElement).value),
      ),
    )
    .toEqual(selection);
  expect(bookings).toEqual([]);
});

test('Buyer login lands on map and remains there after reload; explicit order return URL survives', async ({
  page,
}, info) => {
  await page.goto('/auth');
  await page.getByLabel('Email', { exact: true }).fill('buyer1@imaniprima.local');
  await page.getByLabel('Password', { exact: true }).fill('ImaniPrima@2026');
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/peta$/);
  await page.reload();
  await expect(page).toHaveURL(/\/peta$/);
  await expect(page.locator('app-listing-map canvas').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.locator('.map-shell')).toBeVisible();
  const viewport = page.viewportSize()!;
  expect(await page.locator('.map-canvas').boundingBox()).toEqual({
    x: 0,
    y: 0,
    width: viewport.width,
    height: viewport.height,
  });
  await page.screenshot({ path: info.outputPath('03-buyer-map.png') });
});
