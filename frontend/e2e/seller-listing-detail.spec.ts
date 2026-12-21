import { expect, Page, test } from '@playwright/test';
import { fillDateTime } from './helpers/date-time';
import { wibDateTime as toDatetimeLocalValue } from '../src/app/core/wib-date-time';

const PASSWORD = 'ImaniPrima@2026';
const LISTING_ID = '20000000-0000-4000-8000-000000000091';
const CATEGORY_ID = 'c0000000-0000-4000-8000-000000000003';
const ATTRIBUTE_CAPACITY_ID = 'd0000000-0000-4000-8000-000000000007';
const ATTRIBUTE_AREA_ID = 'd0000000-0000-4000-8000-000000000008';
const ATTRIBUTE_HANDLING_ID = 'd0000000-0000-4000-8000-000000000009';
const AVAILABLE_ID = '30000000-0000-4000-8000-000000000091';
const RESERVED_ID = '30000000-0000-4000-8000-000000000092';
const FIXED_NOW = new Date('2026-07-27T02:00:00.000Z');
const MEDIA_ID = '40000000-0000-4000-8000-000000000091';
const EXISTING_MEDIA_ID = '40000000-0000-4000-8000-000000000090';

function apiData<T>(data: T) {
  return { success: true, message: 'OK', data };
}

async function loginAsSeller(page: Page): Promise<void> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill('vendor1@imaniprima.local');
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/assets$/);
}

function categoryFixture() {
  return {
    id: CATEGORY_ID,
    name: 'Layanan Kurir',
    slug: 'courier-service',
    description: 'Layanan pengiriman dokumen.',
    durationUnit: 'day',
    status: 'ACTIVE',
    attributes: [
      {
        id: ATTRIBUTE_CAPACITY_ID,
        categoryId: CATEGORY_ID,
        label: 'Kapasitas Dokumen Harian',
        isRequired: true,
        isFilterable: true,
        sortOrder: 0,
        attributeType: {
          id: 'type-1',
          code: 'NUMERIC_SPEC',
          name: 'Numeric Spec',
          valueType: 'NUMBER',
        },
      },
      {
        id: ATTRIBUTE_AREA_ID,
        categoryId: CATEGORY_ID,
        label: 'Area Layanan',
        isRequired: true,
        isFilterable: true,
        sortOrder: 1,
        attributeType: {
          id: 'type-2',
          code: 'LOCATION',
          name: 'Location',
          valueType: 'LOCATION',
        },
      },
      {
        id: ATTRIBUTE_HANDLING_ID,
        categoryId: CATEGORY_ID,
        label: 'Tingkat Penanganan',
        isRequired: true,
        isFilterable: true,
        sortOrder: 2,
        options: { values: ['STANDARD', 'SECURE', 'PRIORITY'] },
        attributeType: {
          id: 'type-3',
          code: 'SINGLE_SELECT_SPEC',
          name: 'Single Select Spec',
          valueType: 'SINGLE_SELECT',
        },
      },
    ],
  };
}

function listingFixture(status = 'ACTIVE', name = 'Kurir Dokumen Eksekutif') {
  const category = categoryFixture();
  return {
    id: LISTING_ID,
    ownerId: '10000000-0000-4000-8000-000000000003',
    categoryId: CATEGORY_ID,
    name,
    description:
      'Layanan kurir khusus dokumen legal dengan serah terima tercatat dan petugas terverifikasi.',
    assetType: 'COURIER_SERVICE',
    status,
    baseLocation: 'Jakarta Selatan',
    serviceArea: 'Jabodetabek',
    metadata: { imageUrl: '/images/marketplace/secure-document-courier.jpg' },
    media: [
      {
        id: EXISTING_MEDIA_ID,
        assetId: LISTING_ID,
        url: '/images/marketplace/secure-document-courier.jpg',
        originalName: 'secure-document-courier.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 120,
        sortOrder: 0,
        createdAt: '2026-07-20T01:05:00.000Z',
      },
    ],
    submittedAt: null,
    reviewedAt: null,
    reviewNote: null,
    createdAt: '2026-07-20T01:00:00.000Z',
    updatedAt: '2026-07-27T02:00:00.000Z',
    category,
    attributeValues: [
      {
        id: 'value-1',
        assetId: LISTING_ID,
        categoryAttributeId: ATTRIBUTE_CAPACITY_ID,
        value: 40,
        categoryAttribute: category.attributes[0],
      },
      {
        id: 'value-2',
        assetId: LISTING_ID,
        categoryAttributeId: ATTRIBUTE_AREA_ID,
        value: 'Jabodetabek',
        categoryAttribute: category.attributes[1],
      },
      {
        id: 'value-3',
        assetId: LISTING_ID,
        categoryAttributeId: ATTRIBUTE_HANDLING_ID,
        value: 'SECURE',
        categoryAttribute: category.attributes[2],
      },
    ],
  };
}

function availabilityFixtures() {
  return [
    {
      id: AVAILABLE_ID,
      assetId: LISTING_ID,
      status: 'AVAILABLE',
      startAt: '2026-07-29T02:00:00.000Z',
      endAt: '2026-07-29T10:00:00.000Z',
      priceAmount: 480000,
      currency: 'IDR',
      notes: 'Armada pagi tersedia.',
    },
    {
      id: RESERVED_ID,
      assetId: LISTING_ID,
      status: 'RESERVED',
      startAt: '2026-07-30T02:00:00.000Z',
      endAt: '2026-07-30T10:00:00.000Z',
      priceAmount: 520000,
      currency: 'IDR',
      notes: 'Dipesan untuk pengiriman kontrak.',
    },
  ];
}

async function mockListingWorkspace(page: Page): Promise<{
  listingUpdates: Array<Record<string, unknown>>;
  availabilityUpdates: Array<Record<string, unknown>>;
  mediaUploads: string[];
  mediaRemovals: string[];
  mediaReorders: string[][];
}> {
  let listing = listingFixture();
  let availabilities = availabilityFixtures();
  const listingUpdates: Array<Record<string, unknown>> = [];
  const availabilityUpdates: Array<Record<string, unknown>> = [];
  const mediaUploads: string[] = [];
  const mediaRemovals: string[] = [];
  const mediaReorders: string[][] = [];

  await page.route(`**/api/v1/assets/${LISTING_ID}`, async (route) => {
    if (route.request().method() === 'PATCH') {
      const payload = route.request().postDataJSON() as Record<string, unknown>;
      listingUpdates.push(payload);
      listing = {
        ...listingFixture('PENDING_APPROVAL', String(payload['name'] || listing.name)),
        ...payload,
        status: 'PENDING_APPROVAL',
        submittedAt: '2026-07-27T04:00:00.000Z',
        updatedAt: '2026-07-27T04:00:00.000Z',
      };
      await route.fulfill({ json: apiData(listing) });
      return;
    }

    await route.fulfill({ json: apiData(listing) });
  });

  await page.route(/\/api\/v1\/categories(\?.*)?$/, (route) =>
    route.fulfill({
      json: apiData({
        items: [categoryFixture()],
        meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
      }),
    }),
  );

  await page.route(`**/api/v1/assets/${LISTING_ID}/availabilities?*`, (route) =>
    route.fulfill({
      json: apiData({
        items: availabilities,
        meta: { page: 1, limit: 100, total: availabilities.length, totalPages: 1 },
      }),
    }),
  );

  await page.route(
    `**/api/v1/assets/${LISTING_ID}/availabilities/${AVAILABLE_ID}`,
    async (route) => {
      const payload = route.request().postDataJSON() as Record<string, unknown>;
      availabilityUpdates.push(payload);
      const updated = { ...availabilities[0], ...payload };
      availabilities = [updated, availabilities[1]];
      await route.fulfill({ json: apiData(updated) });
    },
  );

  await page.route(`**/api/v1/assets/${LISTING_ID}/media`, async (route) => {
    mediaUploads.push(route.request().method());
    listing = {
      ...listing,
      status: 'DRAFT',
      media: [
        ...(listing.media || []),
        {
          id: MEDIA_ID,
          assetId: LISTING_ID,
          url: '/images/marketplace/courier-service.jpg',
          originalName: 'courier-service.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 128,
          sortOrder: 0,
          createdAt: '2026-07-27T03:00:00.000Z',
        },
      ],
    };
    await route.fulfill({ status: 201, json: apiData(listing) });
  });

  await page.route(`**/api/v1/assets/${LISTING_ID}/media/${EXISTING_MEDIA_ID}`, async (route) => {
    mediaRemovals.push(route.request().method());
    listing = {
      ...listing,
      media: (listing.media || []).filter((media) => media.id !== EXISTING_MEDIA_ID),
    };
    await route.fulfill({ json: apiData(listing) });
  });

  await page.route(`**/api/v1/assets/${LISTING_ID}/media/${MEDIA_ID}`, async (route) => {
    mediaRemovals.push(route.request().method());
    listing = {
      ...listing,
      media: (listing.media || []).filter((media) => media.id !== MEDIA_ID),
    };
    await route.fulfill({ json: apiData(listing) });
  });

  await page.route(`**/api/v1/assets/${LISTING_ID}/media/order`, async (route) => {
    const payload = route.request().postDataJSON() as { mediaIds: string[] };
    mediaReorders.push(payload.mediaIds);
    const mediaById = new Map((listing.media || []).map((media) => [media.id, media]));
    listing = {
      ...listing,
      media: payload.mediaIds.map((id, sortOrder) => ({ ...mediaById.get(id), sortOrder })),
    };
    await route.fulfill({ json: apiData(listing) });
  });

  return { listingUpdates, availabilityUpdates, mediaUploads, mediaRemovals, mediaReorders };
}

async function mockRejectedListingReview(page: Page): Promise<{ submissions: () => number }> {
  let listing = {
    ...listingFixture('REJECTED', 'Kurir Dokumen Eksekutif'),
    metadata: {},
    media: [],
    submittedAt: '2026-07-25T02:00:00.000Z',
    reviewedAt: '2026-07-26T03:00:00.000Z',
    reviewNote: 'Tambahkan foto armada dan perjelas area layanan sebelum dikirim ulang.',
  };
  let submissionCount = 0;

  await page.route(`**/api/v1/assets/${LISTING_ID}`, (route) =>
    route.fulfill({ json: apiData(listing) }),
  );
  await page.route(/\/api\/v1\/categories(\?.*)?$/, (route) =>
    route.fulfill({
      json: apiData({
        items: [categoryFixture()],
        meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
      }),
    }),
  );
  await page.route(`**/api/v1/assets/${LISTING_ID}/availabilities?*`, (route) =>
    route.fulfill({
      json: apiData({
        items: availabilityFixtures(),
        meta: { page: 1, limit: 100, total: 2, totalPages: 1 },
      }),
    }),
  );
  await page.route(`**/api/v1/assets/${LISTING_ID}/media`, async (route) => {
    listing = {
      ...listing,
      media: [
        ...(listing.media || []),
        {
          id: MEDIA_ID,
          assetId: LISTING_ID,
          url: '/images/marketplace/courier-service.jpg',
          originalName: 'armada.png',
          mimeType: 'image/png',
          sizeBytes: 128,
          sortOrder: (listing.media || []).length,
          createdAt: '2026-07-27T03:00:00.000Z',
        },
      ],
    };
    await route.fulfill({ status: 201, json: apiData(listing) });
  });
  await page.route(`**/api/v1/assets/${LISTING_ID}/submit`, async (route) => {
    submissionCount += 1;
    listing = {
      ...listing,
      status: 'PENDING_APPROVAL',
      submittedAt: '2026-07-27T04:00:00.000Z',
      reviewedAt: null,
      reviewNote: null,
    };
    await route.fulfill({ json: apiData(listing) });
  });

  return { submissions: () => submissionCount };
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

async function capture(page: Page, path: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  await page.screenshot({ path, fullPage: true });
}

test('seller can cancel a produk pin by selecting it again and autofill an OSM address', async ({
  page,
}, testInfo) => {
  await page.route('**/api/v1/meta/maps/config', (route) =>
    route.fulfill({ json: apiData({ provider: 'osm', browserKey: null, searchEnabled: true }) }),
  );
  await page.route('**/api/v1/meta/maps/reverse?*', (route) =>
    route.fulfill({
      json: apiData({
        point: { latitude: -6.1754, longitude: 106.8272 },
        label: 'Monumen Nasional, Gambir',
        address: {
          provinceCode: '31',
          province: 'DKI Jakarta',
          regencyCode: '31.71',
          regency: 'Kota Administrasi Jakarta Pusat',
          districtCode: '31.71.01',
          district: 'Gambir',
          villageCode: '31.71.01.1001',
          village: 'Gambir',
          street: 'Jalan Medan Merdeka Utara',
        },
      }),
    }),
  );
  await loginAsSeller(page);
  await mockListingWorkspace(page);
  await page.goto(`/assets/${LISTING_ID}`);
  await page.getByRole('button', { name: 'Edit produk', exact: true }).click();
  const picker = page.locator('app-location-picker');
  await picker.getByText('Koordinat manual', { exact: true }).click();
  await picker.getByLabel('Latitude', { exact: true }).fill('-6.1754');
  await picker.getByLabel('Longitude', { exact: true }).fill('106.8272');
  await picker.getByRole('button', { name: 'Tampilkan di peta', exact: true }).click();
  await picker.getByRole('button', { name: 'Konfirmasi titik', exact: true }).click();
  await expect(
    page.locator('app-address-picker').getByRole('button', { name: 'Provinsi', exact: true }),
  ).toContainText('DKI Jakarta');
  await expect(
    page
      .locator('app-address-picker')
      .getByRole('button', { name: 'Kelurahan / Desa', exact: true }),
  ).toContainText('Gambir');
  const canvas = picker.locator('.ol-viewport');
  await canvas.scrollIntoViewIfNeeded();
  await page.waitForTimeout(350);
  const box = await canvas.boundingBox();
  if (!box) throw new Error('Produk location map missing');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.click(x, y);
  await expect(picker.locator('.pin-status')).toContainText('Belum ada titik');
  await page.mouse.click(x, y);
  await expect(picker.locator('.pin-status')).toContainText('belum disimpan');
  await page.mouse.dblclick(x, y);
  await expect(picker.locator('.pin-status')).toContainText('Belum ada titik');
  await page.screenshot({ path: testInfo.outputPath('pin-reselect-cancel.png'), fullPage: true });
});

test('seller edits a produk and manages its availability calendar', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await loginAsSeller(page);
  const requests = await mockListingWorkspace(page);
  await page.goto(`/assets/${LISTING_ID}`);

  await expect(page.getByRole('heading', { name: 'Kurir Dokumen Eksekutif' })).toBeVisible();
  await expect(page.locator('.listing-media img')).toBeVisible();
  await expect(page.getByText('Kapasitas Dokumen Harian')).toBeVisible();
  await expect(page.getByText('40', { exact: true })).toBeVisible();
  await expect(page.getByText('5 dari 5 syarat terpenuhi')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-listing-overview.png'));

  await page.locator('input[type="file"][accept*="image/jpeg"]').setInputFiles({
    name: 'service-profile.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('not-an-image'),
  });
  await expect(page.locator('.media-feedback')).toContainText('JPG, PNG, atau WebP');
  expect(requests.mediaUploads).toEqual([]);

  await page.locator('input[type="file"][accept*="image/jpeg"]').setInputFiles({
    name: 'courier-service.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
  });
  await expect(
    page.getByText(
      'Foto ditambahkan. Produk kembali menjadi draft dan perlu dikirim untuk ditinjau.',
    ),
  ).toBeVisible();
  await expect(page.getByText('2 dari 8 foto', { exact: false })).toBeVisible();
  expect(requests.mediaUploads).toEqual(['POST']);

  const secondPhoto = page.locator('figure.media-item').filter({ hasText: 'Foto 2' });
  await secondPhoto.getByTitle('Jadikan foto sampul').click();
  await expect(page.getByText('Foto utama produk berhasil diperbarui.')).toBeVisible();
  expect(requests.mediaReorders).toEqual([[MEDIA_ID, EXISTING_MEDIA_ID]]);
  await capture(page, testInfo.outputPath('seller-listing-media.png'));

  await page.locator('figure.media-item').first().getByTitle('Hapus foto').click();
  await page.locator('figure.media-item').first().getByTitle('Konfirmasi hapus foto').click();
  await expect(page.getByText('Foto produk berhasil dihapus.')).toBeVisible();
  await expect(page.getByText('1 dari 8 foto', { exact: false })).toBeVisible();

  await page.getByTitle('Hapus foto').click();
  await page.getByTitle('Konfirmasi hapus foto').click();
  await expect(page.locator('.media-empty')).toContainText('Belum ada foto');
  expect(requests.mediaRemovals).toEqual(['DELETE', 'DELETE']);

  await page.getByRole('button', { name: 'Edit produk' }).click();
  await page.getByLabel('Nama produk').fill('Kurir Dokumen Eksekutif Plus');
  await page.getByLabel('Area layanan', { exact: true }).fill('Jabodetabek dan Bandung');
  await expect(page.getByLabel('Kapasitas Dokumen Harian')).toHaveValue('40');
  // An older listing has no base rate; saving must say why instead of failing silently.
  await page.getByRole('button', { name: 'Simpan perubahan' }).click();
  await expect(page.getByText('Isi tarif dasar minimal Rp1.')).toBeVisible();
  expect(requests.listingUpdates).toHaveLength(0);
  await page.getByLabel('Tarif dasar').fill('500000');
  await page.getByRole('button', { name: 'Simpan perubahan' }).click();

  await expect(
    page.getByText('Perubahan tersimpan dan produk masuk antrean peninjauan.'),
  ).toBeVisible();
  expect(requests.listingUpdates).toHaveLength(1);
  expect(requests.listingUpdates[0]).toEqual(
    expect.objectContaining({
      name: 'Kurir Dokumen Eksekutif Plus',
      serviceArea: 'Jabodetabek dan Bandung',
      categoryId: CATEGORY_ID,
      defaultPriceAmount: 500000,
    }),
  );

  await page.getByRole('tab', { name: /Jadwal & harga/ }).click();
  await expect(page.getByRole('heading', { name: 'Juli 2026' })).toBeVisible();
  // Phones show the agenda list below as the schedule; the seven-column grid is desktop only.
  if (testInfo.project.name.startsWith('mobile')) {
    await expect(page.locator('.calendar-grid')).toBeHidden();
  } else {
    await expect(page.locator('.calendar-grid')).toBeVisible();
  }
  const availableRow = page
    .locator('article.agenda-row')
    .filter({ hasText: 'Armada pagi tersedia.' });
  const reservedRow = page
    .locator('article.agenda-row')
    .filter({ hasText: 'Dipesan untuk pengiriman kontrak.' });
  await expect(availableRow.getByText('Tersedia', { exact: true })).toBeVisible();
  await expect(reservedRow.getByText('Dipesan', { exact: true })).toBeVisible();
  await expect(reservedRow.getByText('Dikunci oleh pesanan')).toBeVisible();

  await availableRow.getByTitle('Edit jadwal').click();
  const dialog = page.getByRole('dialog', { name: 'Edit jadwal' });
  const startInput = dialog.getByLabel('Tersedia mulai', { exact: true });
  const endInput = dialog.getByLabel('Tersedia sampai', { exact: true });
  const saveButton = dialog.getByRole('button', { name: 'Simpan jadwal' });
  const originalStart = `${await startInput.inputValue()}T${await dialog.getByLabel('Jam Tersedia mulai', { exact: true }).inputValue()}:${await dialog.getByLabel('Menit Tersedia mulai', { exact: true }).inputValue()}`;
  const originalEnd = `${await endInput.inputValue()}T${await dialog.getByLabel('Jam Tersedia sampai', { exact: true }).inputValue()}:${await dialog.getByLabel('Menit Tersedia sampai', { exact: true }).inputValue()}`;

  await expect(dialog.getByRole('region', { name: 'Ringkasan ketersediaan' })).toContainText(
    /480[.,]000\s*\/ hari/,
  );

  await fillDateTime(dialog, 'Tersedia mulai', toDatetimeLocalValue('2026-07-30T03:00:00.000Z'));
  await fillDateTime(dialog, 'Tersedia sampai', toDatetimeLocalValue('2026-07-30T05:00:00.000Z'));
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(saveButton).toBeEnabled();
  await saveButton.click();
  await expect(dialog.getByRole('alert')).toContainText('Bertabrakan dengan jadwal dipesan');
  await expect(dialog.getByRole('heading', { name: 'Edit jadwal' })).toBeInViewport();
  await expect(dialog.getByRole('alert')).toBeInViewport();
  await expect(saveButton).toBeInViewport();
  await capture(page, testInfo.outputPath('seller-availability-conflict.png'));

  await fillDateTime(dialog, 'Tersedia mulai', originalStart);
  await fillDateTime(dialog, 'Tersedia sampai', originalEnd);
  await dialog.getByLabel('Tarif per hari').fill('525000');
  await dialog.getByLabel('Catatan').fill('Armada pagi dan petugas cadangan tersedia.');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog.getByText('Rp525.000 / hari', { exact: true })).toBeVisible();
  await expect(saveButton).toBeEnabled();
  await saveButton.click();

  await expect(page.getByText('Perubahan jadwal berhasil disimpan.')).toBeVisible();
  const updatedAvailableRow = page
    .locator('article.agenda-row')
    .filter({ hasText: 'Armada pagi dan petugas cadangan tersedia.' });
  await expect(updatedAvailableRow.getByText('Rp525.000')).toBeVisible();
  expect(requests.availabilityUpdates).toHaveLength(1);
  expect(requests.availabilityUpdates[0]).toEqual(
    expect.objectContaining({ priceAmount: 525000, status: 'AVAILABLE' }),
  );
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-availability-calendar.png'));
});

test('seller completes draft setup and resumes saved progress', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await loginAsSeller(page);
  let listing = {
    ...listingFixture('DRAFT'),
    metadata: { imageUrl: '' },
    media: [] as ReturnType<typeof listingFixture>['media'],
  };
  const slots: ReturnType<typeof availabilityFixtures> = [];
  let submissions = 0;
  await page.route(`**/api/v1/assets/${LISTING_ID}`, (route) =>
    route.fulfill({ json: apiData(listing) }),
  );
  await page.route(/\/api\/v1\/categories(\?.*)?$/, (route) =>
    route.fulfill({
      json: apiData({
        items: [categoryFixture()],
        meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
      }),
    }),
  );
  await page.route(`**/api/v1/assets/${LISTING_ID}/availabilities?*`, (route) =>
    route.fulfill({
      json: apiData({
        items: slots,
        meta: { page: 1, limit: 100, total: slots.length, totalPages: 1 },
      }),
    }),
  );
  await page.route(`**/api/v1/assets/${LISTING_ID}/availabilities`, async (route) => {
    const slot = { ...availabilityFixtures()[0], ...route.request().postDataJSON() };
    slots.push(slot);
    await route.fulfill({ status: 201, json: apiData(slot) });
  });
  await page.route(`**/api/v1/assets/${LISTING_ID}/media`, async (route) => {
    listing = { ...listing, media: listingFixture().media };
    await route.fulfill({ status: 201, json: apiData(listing) });
  });
  await page.route(`**/api/v1/assets/${LISTING_ID}/submit`, async (route) => {
    submissions++;
    listing = { ...listing, status: 'PENDING_APPROVAL' };
    await route.fulfill({ json: apiData(listing) });
  });
  await page.goto(`/assets/${LISTING_ID}?setup=1`);
  const guide = page.getByRole('region', { name: 'Lengkapi produk, selangkah demi selangkah' });
  await expect(guide).toContainText('0/4 langkah selesai');
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-setup-start.png'));
  await guide.locator('footer').getByRole('button', { name: 'Tambahkan media' }).click();
  await expect(
    page.getByRole('region', { name: 'Galeri foto layanan', exact: true }),
  ).toBeFocused();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'layanan.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jN1sAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await expect(guide).toContainText('1/4 langkah selesai');
  await guide.locator('footer').getByRole('button', { name: 'Atur jadwal & harga' }).click();
  await expect(page).toHaveURL(/setup=1.*tab=availability/);
  await expect(page.getByRole('region', { name: 'Jadwal dan harga produk' })).toBeFocused();
  await page.getByRole('button', { name: 'Tambah jadwal', exact: true }).first().click();
  const schedule = page.getByRole('dialog');
  await fillDateTime(schedule, 'Tersedia mulai', toDatetimeLocalValue('2026-07-29T02:00:00.000Z'));
  await fillDateTime(schedule, 'Tersedia sampai', toDatetimeLocalValue('2026-07-29T10:00:00.000Z'));
  await schedule.getByLabel('Tarif per hari').fill('480000');
  await schedule.getByRole('button', { name: 'Simpan jadwal' }).click();
  await expect(guide).toContainText('2/4 langkah selesai');
  await page.reload();
  await expect(guide).toContainText('2/4 langkah selesai');
  await guide.getByRole('button', { name: 'Lanjutkan nanti' }).click();
  await expect(guide).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has('setup')).toBe(false);
  await page.getByRole('button', { name: 'Lanjutkan persiapan produk' }).click();
  await guide.locator('footer').getByRole('button', { name: 'Periksa kesiapan produk' }).click();
  const readiness = page.getByRole('region', { name: 'Periksa kesiapan produk' });
  await expect(readiness).toBeFocused();
  await readiness.getByRole('button', { name: 'Saya sudah memeriksa produk' }).click();
  await expect(guide).toContainText('3/4 langkah selesai');
  await expectNoHorizontalOverflow(page);
  await guide.screenshot({ path: testInfo.outputPath('seller-setup-ready.png') });
  await readiness.getByRole('button', { name: 'Lanjut ke pengiriman' }).click();
  const confirm = page.getByRole('dialog', { name: 'Kirim produk?' });
  expect(submissions).toBe(0);
  await expect(confirm).toContainText('5/5 lengkap');
  await capture(page, testInfo.outputPath('seller-setup-submit.png'));
  await confirm.getByRole('button', { name: 'Konfirmasi kirim', exact: true }).click();
  const completed = page.getByRole('region', { name: 'Persiapan selesai' });
  await expect(completed).toContainText('4/4 langkah selesai');
  await expect(completed).toContainText('antrean peninjauan');
  expect(submissions).toBe(1);
  await expectNoHorizontalOverflow(page);
  await completed.screenshot({ path: testInfo.outputPath('seller-setup-complete.png') });
});

test('seller follows admin feedback and confirms a rejected produk resubmission', async ({
  page,
}, testInfo) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await loginAsSeller(page);
  const requests = await mockRejectedListingReview(page);
  await page.goto(`/assets/${LISTING_ID}`);

  await expect(page.getByText('Catatan peninjauan', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Tambahkan foto armada dan perjelas area layanan sebelum dikirim ulang.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Perbaiki informasi' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-listing-revision-guidance.png'));

  await page.getByRole('button', { name: 'Perbaiki informasi' }).click();
  await expect(page.getByRole('heading', { name: 'Perbarui informasi layanan' })).toBeVisible();
  await page.getByRole('button', { name: 'Batal', exact: true }).click();

  await page.getByRole('button', { name: 'Kirim ulang untuk ditinjau' }).click();
  const dialog = page.getByRole('dialog', { name: 'Kirim ulang produk?' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('4/5 lengkap')).toBeVisible();
  await expect(dialog.getByText('Foto sampul tersedia')).toBeVisible();
  await expect(dialog.getByText('1 bagian masih belum lengkap.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Konfirmasi kirim ulang' })).toBeDisabled();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-listing-resubmit-confirmation.png'));

  await dialog.getByRole('button', { name: 'Periksa kembali' }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'armada.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jN1sAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await page.getByRole('button', { name: 'Kirim ulang untuk ditinjau' }).click();
  await expect(dialog.getByText('5/5 lengkap')).toBeVisible();
  await dialog.getByRole('button', { name: 'Konfirmasi kirim ulang' }).click();

  await expect(page.getByText('Produk berhasil dikirim untuk ditinjau.')).toBeVisible();
  await expect(page.getByText('Menunggu tinjauan', { exact: true }).first()).toBeVisible();
  expect(requests.submissions()).toBe(1);
  await expectNoHorizontalOverflow(page);
});
