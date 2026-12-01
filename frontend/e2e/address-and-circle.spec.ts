import { expect, Locator, Page, test } from '@playwright/test';

const categoryId = 'c0000000-0000-4000-8000-000000000090';
const requestId = '40000000-0000-4000-8000-000000000090';
const envelope = (data: unknown) => ({ success: true, message: 'OK', data });
const address = {
  provinceCode: '31',
  province: 'DKI Jakarta',
  regencyCode: '31.71',
  regency: 'Kota Administrasi Jakarta Pusat',
  districtCode: '31.71.01',
  district: 'Gambir',
  villageCode: '31.71.01.1001',
  village: 'Gambir',
  street: 'Jalan Medan Merdeka Utara',
};

async function login(page: Page, role: 'buyer' | 'vendor') {
  await page.goto('/auth');
  await page.getByLabel('Email', { exact: true }).fill(`${role}1@imaniprima.local`);
  await page.getByLabel('Password', { exact: true }).fill('ImaniPrima@2026');
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).not.toHaveURL(/\/auth$/);
}

async function circleLayout(circles: Locator) {
  const metrics = await circles.evaluateAll((nodes) =>
    nodes.map((node) => {
      const box = node.getBoundingClientRect();
      const css = getComputedStyle(node);
      const svg = node.querySelector('svg')?.getBoundingClientRect();
      return {
        width: box.width,
        height: box.height,
        lineHeight: css.lineHeight,
        fontSize: css.fontSize,
        shrink: css.flexShrink,
        offsetX: svg ? Math.abs(svg.x + svg.width / 2 - (box.x + box.width / 2)) : 0,
        offsetY: svg ? Math.abs(svg.y + svg.height / 2 - (box.y + box.height / 2)) : 0,
      };
    }),
  );
  expect(metrics.length).toBeGreaterThan(0);
  for (const m of metrics) {
    expect(Math.abs(m.width - m.height)).toBeLessThanOrEqual(1);
    expect(m.lineHeight).toBe(m.fontSize);
    expect(m.shrink).toBe('0');
    expect(m.offsetX).toBeLessThanOrEqual(1);
    expect(m.offsetY).toBeLessThanOrEqual(1);
  }
}

test('buyer searches origin and pastes an OSM destination with complete address payload', async ({
  page,
}, testInfo) => {
  await login(page, 'buyer');
  const category = {
    id: categoryId,
    name: 'Angkutan Barang QA',
    slug: 'qa-address',
    durationUnit: 'hour',
    status: 'ACTIVE',
    attributes: [],
  };
  await page.route(/\/api\/v1\/categories(\?.*)?$/, (route) =>
    route.fulfill({
      json: envelope({ items: [category], meta: { page: 1, limit: 100, total: 1, totalPages: 1 } }),
    }),
  );
  await page.route('**/api/v1/meta/maps/config', (route) =>
    route.fulfill({ json: envelope({ provider: 'osm', browserKey: null, searchEnabled: true }) }),
  );
  await page.route('**/api/v1/meta/maps/search?*', (route) =>
    route.fulfill({
      json: envelope([
        {
          id: 'monas',
          label: 'Monumen Nasional',
          address: 'Monumen Nasional, Jakarta Pusat',
          point: { latitude: -6.1754, longitude: 106.8272 },
        },
      ]),
    }),
  );
  await page.route('**/api/v1/meta/maps/reverse?*', (route) =>
    route.fulfill({
      json: envelope({
        point: { latitude: -6.1754, longitude: 106.8272 },
        label: 'Monas',
        address,
      }),
    }),
  );
  let payload: Record<string, unknown> | null = null;
  await page.route('**/api/v1/service-requests', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    payload = route.request().postDataJSON();
    await route.fulfill({
      status: 201,
      json: envelope({
        ...payload,
        id: requestId,
        metadata: { address, destinationAddress: address },
      }),
    });
  });
  await page.route(`**/api/v1/service-requests/${requestId}`, (route) =>
    route.fulfill({
      json: envelope({
        ...payload,
        id: requestId,
        category,
        requestedAttributeValues: [],
        metadata: { address, destinationAddress: address },
      }),
    }),
  );
  await page.goto('/buyer/requests/new');
  const form = page.locator('form.request-editor');
  await form.getByLabel('Jenis layanan').selectOption(categoryId);
  await form.getByLabel('Judul kebutuhan').fill('Pengangkutan peralatan acara');
  await form
    .getByLabel('Ruang lingkup')
    .fill('Angkut perlengkapan acara dengan penanganan aman sesuai jadwal.');
  await circleLayout(page.locator('.creation-progress li b'));
  await page.getByRole('button', { name: 'Lanjut ke lokasi & jadwal' }).click();
  const origin = page.getByRole('group', { name: 'Lokasi pelaksanaan', exact: true });
  await origin.getByRole('searchbox').fill('monas');
  await origin.getByRole('button', { name: 'Cari', exact: true }).click();
  await origin.getByRole('button', { name: /Monumen Nasional Monumen Nasional/ }).click();
  await expect(origin.getByLabel('Alamat lengkap')).toHaveValue(address.street);
  await expect(origin.getByRole('button', { name: 'Kelurahan / Desa', exact: true })).toContainText(
    'Gambir',
  );
  await form.getByRole('checkbox', { name: 'Layanan memerlukan lokasi tujuan berbeda' }).check();
  const destination = page.getByRole('group', { name: 'Lokasi tujuan', exact: true });
  await destination
    .getByRole('searchbox')
    .fill('https://www.openstreetmap.org/?mlat=-6.1754&mlon=106.8272#map=18/-6.1754/106.8272');
  await destination.getByRole('button', { name: 'Cari', exact: true }).click();
  await expect(destination.getByLabel('Alamat lengkap')).toHaveValue(address.street);
  await destination.getByLabel('Alamat lengkap').fill('Jalan Medan Merdeka Utara 12, pintu timur');
  await form.getByLabel('Anggaran maksimum').fill('800000');
  await circleLayout(page.locator('.creation-progress li b'));
  await expect(page.locator('app-address-picker')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('reverse-address-search.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Periksa draf' }).click();
  await expect(page.getByRole('heading', { name: 'Review kebutuhan' })).toBeVisible();
  await page.getByRole('button', { name: 'Simpan draf', exact: true }).click();
  await expect.poll(() => payload).not.toBeNull();
  expect(payload).toMatchObject({
    address,
    destinationAddress: { ...address, street: 'Jalan Medan Merdeka Utara 12, pintu timur' },
  });
});

test('seller produk wizard uses one shared search and centres numbered and checked markers', async ({
  page,
}, testInfo) => {
  await login(page, 'vendor');
  await page.getByRole('button', { name: 'Tambah produk', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Buat produk baru' });
  await circleLayout(dialog.locator('.listing-creator-steps button > span'));
  // A button with role=radio: click, then wait for Angular to render aria-checked.
  const category = dialog.getByRole('radio').first();
  await category.click();
  await expect(category).toHaveAttribute('aria-checked', 'true');
  await dialog.getByRole('button', { name: 'Lanjut', exact: true }).click();
  await expect(dialog.locator('app-address-picker app-place-search')).toHaveCount(1);
  await expect(dialog.locator('app-location-picker app-place-search')).toHaveCount(0);
  const pin = dialog.locator('app-location-picker');
  await expect(pin.locator('.manual-point')).not.toHaveAttribute('open');
  await expect(pin.locator('.crosshair')).toHaveCount(0);
  await pin.locator('.manual-point summary').click();
  await pin.getByLabel('Latitude', { exact: true }).fill('-6.2');
  await pin.getByLabel('Longitude', { exact: true }).fill('106.8');
  await pin.getByRole('button', { name: 'Tampilkan di peta', exact: true }).click();
  await expect(pin.locator('.pin-status')).toContainText('belum disimpan');
  await pin.getByRole('button', { name: 'Konfirmasi titik', exact: true }).click();
  await expect(pin.locator('.pin-status')).toContainText('-6.200000, 106.800000');
  await pin.getByLabel('Latitude', { exact: true }).fill('-6.3');
  await pin.getByRole('button', { name: 'Tampilkan di peta', exact: true }).click();
  await pin.getByRole('button', { name: 'Batalkan perubahan', exact: true }).click();
  await expect(pin.getByLabel('Latitude', { exact: true })).toHaveValue('-6.2');
  await circleLayout(dialog.locator('.listing-creator-steps button > span'));
  await expect(dialog.locator('.listing-creator-steps svg')).not.toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath('seller-centred-markers.png'),
    fullPage: true,
  });
});
