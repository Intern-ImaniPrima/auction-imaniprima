import { expect, test } from '@playwright/test';

const ID = '20000000-0000-4000-8000-000000000092';
const envelope = (data: unknown) => ({ success: true, message: 'OK', data });
const paged = (items: unknown[]) => ({
  items,
  meta: { page: 1, limit: 100, total: items.length, totalPages: 1 },
});

test('seller edits route without accidental drag points and uses private device location', async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(90_000);
  const origin = new URL(testInfo.project.use.baseURL!).origin;
  await context.grantPermissions(['geolocation'], { origin });
  await context.setGeolocation({ latitude: -6.2, longitude: 106.8, accuracy: 12 });
  await page.route('**/api/v1/meta/maps/config', (route) =>
    route.fulfill({ json: envelope({ provider: 'osm', browserKey: null, searchEnabled: true }) }),
  );
  await page.route('**/api/v1/meta/maps/search?*', (route) =>
    route.fulfill({
      json: envelope([
        {
          id: 'osm-monas',
          label: 'Monas',
          address: 'Monumen Nasional, Jakarta',
          point: { latitude: -6.1754, longitude: 106.8272 },
        },
      ]),
    }),
  );
  await page.route('**/api/v1/meta/maps/resolve-link?*', (route) =>
    route.fulfill({
      json: envelope({ point: { latitude: -6.1754, longitude: 106.8272 }, query: null }),
    }),
  );
  await page.route('**/api/v1/assets/me?*', (route) =>
    route.fulfill({
      json: envelope(
        paged([
          {
            id: ID,
            name: 'Truk CDD Jakarta',
            status: 'DRAFT',
            totalQuantity: 1,
            locationMode: 'MOVING',
            trackingMode: 'SIMULATED',
            category: { id: 'qa-truck', name: 'Sewa Truk', trackingEnabled: true },
            metadata: { address: { provinceCode: '31', regencyCode: '31.74' } },
          },
        ]),
      ),
    }),
  );
  await page.route('**/api/v1/tracking/me?*', (route) =>
    route.fulfill({ json: envelope({ ...paged([]), source: 'SIMULATED', isLiveGps: false }) }),
  );
  await page.route('**/api/v1/orders/me/workspace?*', (route) =>
    route.fulfill({ json: envelope({ ...paged([]), facets: {} }) }),
  );
  let submitted: Record<string, unknown> | null = null;
  await page.route('**/api/v1/tracking/units', (route) => {
    submitted = route.request().postDataJSON();
    return route.fulfill({
      status: 201,
      json: envelope({
        ...submitted,
        id: 'unit-editor',
        asset: { id: ID, name: 'Truk CDD Jakarta' },
        position: { latitude: -6.2, longitude: 106.8, generatedAt: new Date().toISOString() },
        source: 'SIMULATED',
        simulationState: 'RUNNING',
        isLiveGps: false,
        assignment: null,
        scheduledAssignments: [],
      }),
    });
  });
  await page.goto('/auth');
  await page.getByLabel('Email', { exact: true }).fill('vendor1@imaniprima.local');
  await page.getByLabel('Password', { exact: true }).fill('ImaniPrima@2026');
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/assets$/);
  await page.goto(`/tracking?assetId=${ID}&create=1`);
  const back = await page
    .getByRole('link', { name: 'Kembali ke produk', exact: true })
    .boundingBox();
  const heading = await page
    .getByRole('heading', { name: 'Pelacakan armada', exact: true })
    .boundingBox();
  const headingSurface = page.locator('.tracking-page > .page-heading-surface');
  const surface = await headingSurface.boundingBox();
  const headingInset = await headingSurface.evaluate((element) =>
    parseFloat(getComputedStyle(element).paddingLeft),
  );
  expect(back).not.toBeNull();
  expect(heading).not.toBeNull();
  expect(surface).not.toBeNull();
  // The shared white header insets its title; the back link aligns with the outer surface.
  expect(Math.abs(back!.x - surface!.x)).toBeLessThan(2);
  expect(Math.abs(heading!.x - surface!.x - headingInset)).toBeLessThan(2);
  expect(back!.width).toBeLessThan(250);
  const form = page.locator('form.unit-form');
  await form.locator('input[name="label"]').fill('Truk CDD 01');
  const search = form.locator('app-place-search');
  await search.getByRole('searchbox').fill('Monumen Nasional Jakarta');
  await search.getByRole('button', { name: 'Cari', exact: true }).click();
  await search.getByRole('button', { name: /Monas Monumen Nasional/ }).click();
  await expect(form.locator('.route-points > li')).toHaveCount(1);
  await form.getByRole('button', { name: 'Kosongkan rute', exact: true }).click();
  await search.getByRole('searchbox').fill('https://maps.app.goo.gl/uat-monas');
  await search.getByRole('button', { name: 'Cari', exact: true }).click();
  await expect(form.locator('.route-points > li')).toHaveCount(1);
  await form.getByRole('button', { name: 'Kosongkan rute', exact: true }).click();
  await search.getByRole('searchbox').fill('-6.2,106.8');
  await search.getByRole('button', { name: 'Cari', exact: true }).click();
  await search.getByRole('searchbox').fill('-6.21,106.81');
  await search.getByRole('button', { name: 'Cari', exact: true }).click();
  const points = form.locator('.route-points > li');
  await expect(points).toHaveCount(2);
  await form.getByRole('button', { name: 'Gambar di peta', exact: true }).click();
  const canvas = page.locator('app-tracking-map .ol-viewport');
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (!box) throw new Error('Map has no visible canvas');
  const x = box.x + box.width * 0.6;
  const y = box.y + box.height * 0.5;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 45, y + 20, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  await expect(points).toHaveCount(2);
  await page.mouse.click(x, y);
  await expect(points).toHaveCount(3);
  // A human second click can be slower than OpenLayers' 250ms double-click timer.
  await page.waitForTimeout(800);
  await page.mouse.click(x, y);
  await expect(points).toHaveCount(2);
  await page.mouse.click(x, y);
  await expect(points).toHaveCount(3);
  await page.mouse.dblclick(x, y);
  await expect(points).toHaveCount(2);
  await expect(form.locator('input[name="route-lat-0"]')).toHaveValue('-6.2');
  await expect(form.locator('input[name="route-lon-1"]')).toHaveValue('106.81');
  await page.mouse.click(x, y);
  await expect(points).toHaveCount(3);
  const addedLatitude = await form.locator('input[name="route-lat-2"]').inputValue();
  const addedLongitude = await form.locator('input[name="route-lon-2"]').inputValue();
  await form.getByRole('button', { name: 'Selesai memilih titik', exact: true }).click();
  await canvas.scrollIntoViewIfNeeded();
  const finishedBox = await canvas.boundingBox();
  if (!finishedBox) throw new Error('Map disappeared after finishing drawing');
  await page.mouse.dblclick(
    finishedBox.x + finishedBox.width * 0.6,
    finishedBox.y + finishedBox.height * 0.5,
  );
  await expect(points).toHaveCount(2);
  await form.getByRole('button', { name: 'Gambar di peta', exact: true }).click();
  await canvas.scrollIntoViewIfNeeded();
  const resumedBox = await canvas.boundingBox();
  if (!resumedBox) throw new Error('Map disappeared after resuming drawing');
  await page.mouse.click(
    resumedBox.x + resumedBox.width * 0.6,
    resumedBox.y + resumedBox.height * 0.5,
  );
  await expect(points).toHaveCount(3);
  await expect(form.locator('input[name="route-lat-2"]')).toHaveValue(addedLatitude);
  await expect(form.locator('input[name="route-lon-2"]')).toHaveValue(addedLongitude);
  await form.getByRole('button', { name: 'Urungkan titik terakhir' }).click();
  await expect(points).toHaveCount(2);
  await form.getByRole('button', { name: 'Batalkan gambar' }).click();
  await expect(points).toHaveCount(2);
  await form.locator('.route-coordinate-editor summary').first().click();
  await form.locator('input[name="route-lat-0"]').fill('-6.201');
  await form.locator('input[name="route-lat-0"]').press('Tab');
  await expect(form.locator('.route-coordinate-editor').first()).toHaveAttribute('open', '');
  await expect(form.locator('input[name="route-lat-0"]')).toHaveValue('-6.201');
  await page.getByRole('button', { name: 'Lokasi perangkat saya', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Lokasi perangkat Anda' })).toContainText(
    '12 m',
  );
  await expect(points).toHaveCount(2);
  await expect(form.locator('input[name="route-lat-0"]')).toHaveValue('-6.201');
  await form.getByRole('button', { name: 'Lihat titik 1 di peta', exact: true }).click();
  await expect(points).toHaveCount(2);
  await page.screenshot({
    path: testInfo.outputPath('01-private-device-and-route.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Hentikan lokasi', exact: true }).click();
  await expect(page.locator('.device-location-status')).toHaveCount(0);
  await form.getByRole('button', { name: 'Daftarkan unit', exact: true }).click();
  await expect(page.locator('app-toast-host')).toContainText('Truk CDD 01 terdaftar');
  expect(submitted).toMatchObject({
    assetId: ID,
    routeCoordinates: [
      [106.8, -6.201],
      [106.81, -6.21],
    ],
  });
  expect(submitted).not.toHaveProperty('deviceLocation');
  await expect(page.locator('body')).not.toHaveJSProperty('scrollWidth', 0);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(overflow).toBe(false);
});
