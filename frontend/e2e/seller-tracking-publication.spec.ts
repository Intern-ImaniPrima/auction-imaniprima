import { expect, test } from '@playwright/test';

const ID = '20000000-0000-4000-8000-000000000091';
const CATEGORY = {
  id: 'c0000000-0000-4000-8000-000000000091',
  name: 'Sewa Truk',
  slug: 'uat-truck',
  trackingEnabled: true,
  durationUnit: 'day',
  status: 'ACTIVE',
  attributes: [],
};
const data = (value: unknown) => ({ success: true, message: 'OK', data: value });
const pageData = (items: unknown[]) => ({
  items,
  meta: { page: 1, limit: 100, total: items.length, totalPages: items.length ? 1 : 0 },
});

test('seller completes tracked stock from produk context and sees submission errors inside the dialog', async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const units: Record<string, unknown>[] = [];
  let submissions = 0;
  let status = 'DRAFT';
  const listing = () => ({
    id: ID,
    ownerId: '10000000-0000-4000-8000-000000000003',
    categoryId: CATEGORY.id,
    name: 'UAT16Nov - Armada CDD Cargo',
    description: 'Enam truk setara untuk distribusi cargo area Jakarta.',
    status,
    assetType: 'VEHICLE',
    baseLocation: 'Jakarta Selatan',
    locationMode: 'MOVING',
    trackingMode: 'SIMULATED',
    totalQuantity: 6,
    category: CATEGORY,
    attributeValues: [],
    createdAt: '2026-11-16T02:00:00Z',
    metadata: { address: { provinceCode: '31', regencyCode: '31.74' } },
    media: [
      {
        id: 'media-qa',
        assetId: ID,
        url: '/images/marketplace/secure-document-courier.jpg',
        sortOrder: 0,
      },
    ],
    trackingReadiness: {
      requiredQuantity: 6,
      registeredQuantity: units.length,
      ready: units.length === 6,
    },
  });
  await page.route(/\/api\/v1\/categories(?:\?.*)?$/, (route) =>
    route.fulfill({ json: data(pageData([CATEGORY])) }),
  );
  await page.route(`**/api/v1/assets/${ID}`, (route) => route.fulfill({ json: data(listing()) }));
  await page.route('**/api/v1/assets/me?*', (route) =>
    route.fulfill({ json: data(pageData([listing()])) }),
  );
  await page.route(`**/api/v1/assets/${ID}/availabilities?*`, (route) =>
    route.fulfill({
      json: data(
        pageData([
          {
            id: 'availability-qa',
            assetId: ID,
            status: 'AVAILABLE',
            startAt: '2099-11-17T02:00:00Z',
            endAt: '2099-11-20T10:00:00Z',
            priceAmount: 500000,
            currency: 'IDR',
          },
        ]),
      ),
    }),
  );
  await page.route('**/api/v1/orders/me/workspace?*', (route) =>
    route.fulfill({ json: data({ ...pageData([]), facets: {} }) }),
  );
  await page.route('**/api/v1/tracking/me?*', (route) =>
    route.fulfill({
      json: data({
        ...pageData(units),
        pollAfterSeconds: 5,
        source: 'SIMULATED',
        isLiveGps: false,
      }),
    }),
  );
  await page.route('**/api/v1/tracking/units', (route) => {
    const payload = route.request().postDataJSON();
    expect(payload.assetId).toBe(ID);
    const unit = {
      ...payload,
      id: `unit-${units.length + 1}`,
      asset: { id: ID, name: listing().name },
      assignment: null,
      scheduledAssignments: [],
      source: 'SIMULATED',
      isLiveGps: false,
      simulationState: 'RUNNING',
      precision: 'EXACT_SIMULATION',
      position: { longitude: 106.82, latitude: -6.25, generatedAt: new Date().toISOString() },
    };
    units.push(unit);
    return route.fulfill({ status: 201, json: data(unit) });
  });
  await page.route(`**/api/v1/assets/${ID}/submit`, (route) => {
    submissions++;
    if (submissions === 1)
      return route.fulfill({
        status: 409,
        json: {
          success: false,
          message: 'Jadwal berubah. Periksa kembali sebelum mengirim produk.',
        },
      });
    status = 'PENDING_APPROVAL';
    return route.fulfill({ json: data(listing()) });
  });

  await page.goto('/auth');
  await page.getByLabel('Email', { exact: true }).fill('vendor1@imaniprima.local');
  await page.getByLabel('Password', { exact: true }).fill('ImaniPrima@2026');
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/assets$/);
  await page.goto(`/assets/${ID}?setup=1`);
  await page
    .locator('.lifecycle-panel')
    .getByRole('button', { name: 'Kirim untuk ditinjau', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Kirim produk?' });
  await expect(dialog).toContainText('0/6 unit');
  await expect(
    dialog.getByRole('button', { name: 'Konfirmasi kirim', exact: true }),
  ).toBeDisabled();
  await expect(dialog.getByText('Siap ditinjau', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('01-tracking-incomplete.png') });
  await dialog.getByRole('link', { name: 'Atur unit pelacakan' }).click();
  await expect(page).toHaveURL(/\/tracking\?assetId=.*create=1.*setup=1/);
  await expect(page.locator('select[name="assetId"]')).toHaveValue(ID);
  await page.screenshot({ path: testInfo.outputPath('02-prefilled-unit-form.png') });
  for (let index = 1; index <= 6; index++) {
    if (index > 1) await page.getByRole('button', { name: 'Daftarkan unit', exact: true }).click();
    const form = page.locator('form.unit-form');
    await form.locator('input[name="label"]').fill(`Cargo CDD ${index}`);
    await form.locator('.route-presets summary').click();
    await form.getByRole('button', { name: /Dalam kota/ }).click();
    await form.getByRole('button', { name: 'Daftarkan unit', exact: true }).click();
    await expect(page.locator('app-toast-host')).toContainText(`Cargo CDD ${index} terdaftar`);
  }
  await page.getByRole('link', { name: 'Kembali ke produk', exact: true }).click();
  await expect(page).toHaveURL(`/assets/${ID}?setup=1`);
  await expect(page.locator('.readiness-panel')).toContainText('6/6 unit');
  await page
    .locator('.lifecycle-panel')
    .getByRole('button', { name: 'Kirim untuk ditinjau', exact: true })
    .click();
  await expect(dialog.getByRole('button', { name: 'Konfirmasi kirim', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Konfirmasi kirim', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Jadwal berubah');
  await expect(dialog.getByRole('alert')).toBeInViewport();
  await expect(dialog.getByRole('button', { name: 'Periksa kembali' })).toBeInViewport({
    ratio: 1,
  });
  await expect(page.locator('.listing-detail-page > .feedback.error')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('03-inline-submit-error.png') });
  await dialog.getByRole('button', { name: 'Konfirmasi kirim', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole('status').filter({ hasText: 'Produk berhasil dikirim' }),
  ).toContainText('Produk berhasil dikirim');
  expect(submissions).toBe(2);
});
