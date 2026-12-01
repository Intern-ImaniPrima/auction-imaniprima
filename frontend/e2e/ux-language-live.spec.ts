import { expect, Page, test } from '@playwright/test';

async function login(page: Page, role: 'buyer' | 'vendor') {
  await page.goto('/auth');
  await page.getByLabel('Email', { exact: true }).fill(`${role}1@imaniprima.local`);
  await page.getByLabel('Password', { exact: true }).fill('ImaniPrima@2026');
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).not.toHaveURL(/\/auth$/);
}

test.beforeEach(({ baseURL }) => {
  if (baseURL !== 'http://127.0.0.1:4306')
    throw new Error('Requires isolated QA4306/3206, never mentor/main');
});

test('guest applies the whole rental interval and quantity, sees mobile essentials and retains selection in detail links', async ({
  page,
}, info) => {
  const category = {
    id: 'cat-ux',
    name: 'Sewa Truk',
    slug: 'sewa-truk',
    status: 'ACTIVE',
    durationUnit: 'hour',
    attributes: [],
  };
  const slot = {
    id: 'slot-ux',
    assetId: 'asset-ux',
    status: 'AVAILABLE',
    startAt: '2099-11-21T00:00:00.000Z',
    endAt: '2099-11-22T00:00:00.000Z',
    priceAmount: 200000,
    currency: 'IDR',
    totalQuantity: 7,
  };
  const asset = {
    id: 'asset-ux',
    categoryId: category.id,
    category,
    name: 'Truk Box CDD untuk Distribusi Jakarta',
    description: 'Truk box dengan pengemudi untuk distribusi barang.',
    assetType: 'VEHICLE',
    totalQuantity: 7,
    status: 'ACTIVE',
    baseLocation: 'Jakarta Selatan',
    owner: { id: 'owner', name: 'Maju Angkutan', verificationStatus: 'VERIFIED' },
    metadata: { imageUrl: '/images/marketplace/truck-box-canter.jpg' },
    attributeValues: [],
    createdAt: '2026-11-01T00:00:00Z',
  };
  const envelope = (data: unknown) => ({ success: true, data });
  await page.route('**/api/v1/public/categories?*', (route) =>
    route.fulfill({
      json: envelope({ items: [category], meta: { page: 1, total: 1, totalPages: 1, limit: 100 } }),
    }),
  );
  const calls: URLSearchParams[] = [];
  await page.route('**/api/v1/public/catalog?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('limit') === '12') calls.push(params);
    return route.fulfill({
      json: envelope({
        items: [{ asset, slots: [slot] }],
        meta: { page: 1, total: 1, totalPages: 1, limit: 12 },
        facets: {
          availableSlotCount: 1,
          verifiedListingCount: 1,
          locationCount: 1,
          categoryCounts: { 'cat-ux': 1 },
          listingPrices: [200000],
          provinceCounts: { '31': 1, '32': 1 },
        },
      }),
    });
  });
  await page.goto('/rentals');
  const card = page.locator('.listing-grid app-rental-listing-card').first();
  await expect(card).toBeVisible();
  await expect(page.getByRole('link', { name: 'Buat kebutuhan', exact: true })).toHaveCount(0);
  await expect(card.locator('.meta-location')).toBeVisible();
  await expect(card.locator('.availability-summary')).toBeVisible();
  if ((page.viewportSize()?.width || 0) < 960)
    await page.getByRole('button', { name: /^Filter/ }).click();
  const before = calls.length;
  await page.locator('.check-list label').first().locator('input').check();
  expect(calls).toHaveLength(before);
  await page.getByLabel('Mulai sewa', { exact: true }).fill('2099-11-21');
  await page.getByLabel('Selesai sewa', { exact: true }).fill('2099-11-21');
  await page.getByLabel('Jam Selesai sewa', { exact: true }).selectOption('12');
  await page.getByLabel('Jumlah unit', { exact: true }).fill('3');
  await page.getByRole('button', { name: 'Terapkan', exact: true }).click();
  await expect.poll(() => calls.length).toBe(before + 1);
  expect(calls.at(-1)?.get('bookingStartAt')).toBe('2099-11-21T02:00:00.000Z');
  expect(calls.at(-1)?.get('bookingEndAt')).toBe('2099-11-21T05:00:00.000Z');
  expect(calls.at(-1)?.get('quantity')).toBe('3');
  await expect(page.locator('.search-selection')).toContainText('3 unit');
  await expect(page.locator('.search-selection')).toContainText('WIB');
  const href = await card.locator('.listing-title a').getAttribute('href');
  const link = new URL(href!, 'http://127.0.0.1:4306');
  expect(link.searchParams.get('quantity')).toBe('3');
  expect(link.searchParams.get('start')).toBe('2099-11-21T09:00');
  expect(link.searchParams.get('end')).toBe('2099-11-21T12:00');
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('01-search-results.png') });
});

test('Seller can keep unfinished product input or explicitly discard it before navigation', async ({
  page,
}, info) => {
  await login(page, 'vendor');
  await page.goto('/assets');
  await page.getByRole('button', { name: 'Tambah produk', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Buat produk baru', exact: true });
  await form.getByRole('radio').first().click();
  await expect(form.getByRole('radio').first()).toHaveAttribute('aria-checked', 'true');
  await form.getByRole('button', { name: 'Lanjut', exact: true }).click();
  await form.getByLabel('Nama produk', { exact: true }).fill('Truk untuk distribusi harian');
  await form.getByRole('button', { name: 'Tutup', exact: true }).click();
  const warning = page.getByRole('dialog', { name: 'Keluar tanpa menyimpan?', exact: true });
  await expect(warning).toBeVisible();
  await warning.getByRole('button', { name: 'Lanjutkan mengisi', exact: true }).click();
  await expect(form.getByLabel('Nama produk', { exact: true })).toHaveValue(
    'Truk untuk distribusi harian',
  );
  await form.getByRole('button', { name: 'Tutup', exact: true }).click();
  await warning.getByRole('button', { name: 'Keluar tanpa menyimpan', exact: true }).click();
  await expect(form).not.toBeVisible();
  await page.getByRole('button', { name: 'Tambah produk', exact: true }).click();
  await form.getByRole('radio').first().click();
  await expect(form.getByRole('radio').first()).toHaveAttribute('aria-checked', 'true');
  await form.getByRole('button', { name: 'Lanjut', exact: true }).click();
  await form.getByLabel('Nama produk', { exact: true }).fill('Produk belum disimpan');
  await page.getByRole('button', { name: 'Tutup', exact: true }).first().click();
  await expect(warning).toBeVisible();
  await page.screenshot({ path: info.outputPath('02-unsaved-product.png') });
  await warning.getByRole('button', { name: 'Keluar tanpa menyimpan', exact: true }).click();
  const stored = await page.evaluate(() =>
    JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
  );
  expect(stored).not.toContain('Produk belum disimpan');
});

test('Buyer request edits are protected when leaving the form', async ({ page }, info) => {
  await login(page, 'buyer');
  await page.goto('/buyer/requests/new');
  await page
    .getByLabel('Judul kebutuhan', { exact: false })
    .fill('Sewa truk untuk distribusi kantor');
  const leave = page
    .locator('a[href="/buyer/requests"]:visible')
    .filter({ hasText: 'Kembali' })
    .first();
  await leave.click();
  const warning = page.getByRole('dialog', { name: 'Keluar tanpa menyimpan?', exact: true });
  await expect(warning).toBeVisible();
  await warning.getByRole('button', { name: 'Lanjutkan mengisi', exact: true }).click();
  await expect(page.getByLabel('Judul kebutuhan', { exact: false })).toHaveValue(
    'Sewa truk untuk distribusi kantor',
  );
  await page.screenshot({ path: info.outputPath('03-unsaved-request.png') });
  await leave.click();
  await warning.getByRole('button', { name: 'Keluar tanpa menyimpan', exact: true }).click();
  await expect(page).toHaveURL(/\/buyer\/requests$/);
});
