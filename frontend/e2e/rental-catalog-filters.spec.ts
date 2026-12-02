import { expect, Page, test } from '@playwright/test';

const CATEGORY_ID = 'c0000000-0000-4000-8000-000000000001';
const VENUE_CATEGORY_ID = 'c0000000-0000-4000-8000-000000000002';
const CAPACITY_ATTRIBUTE_ID = 'c1000000-0000-4000-8000-000000000001';
const HANDLING_ATTRIBUTE_ID = 'c1000000-0000-4000-8000-000000000002';
const TRACKING_ATTRIBUTE_ID = 'c1000000-0000-4000-8000-000000000003';
const COURIER_ASSET_ID = '20000000-0000-4000-8000-000000000001';
const VENUE_ASSET_ID = '20000000-0000-4000-8000-000000000002';

const buyer = {
  id: '10000000-0000-4000-8000-000000000001',
  name: 'Buyer Catalog',
  email: 'buyer.catalog@imaniprima.local',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['BUYER'],
};

const categories = [
  {
    id: CATEGORY_ID,
    name: 'Layanan Kurir',
    slug: 'layanan-kurir',
    description: 'Pengiriman dokumen dan paket korporat.',
    durationUnit: 'hour',
    status: 'ACTIVE',
    attributes: [
      {
        id: CAPACITY_ATTRIBUTE_ID,
        categoryId: CATEGORY_ID,
        label: 'Kapasitas Dokumen Harian',
        isRequired: true,
        isFilterable: true,
        sortOrder: 0,
        validation: { min: 1, max: 200 },
        attributeType: {
          id: 'b1000000-0000-4000-8000-000000000001',
          code: 'CAPACITY',
          name: 'Kapasitas',
          valueType: 'NUMBER',
        },
      },
      {
        id: HANDLING_ATTRIBUTE_ID,
        categoryId: CATEGORY_ID,
        label: 'Tingkat Penanganan',
        isRequired: true,
        isFilterable: true,
        sortOrder: 1,
        options: { values: ['STANDARD', 'SECURE', 'PRIORITY'] },
        attributeType: {
          id: 'b1000000-0000-4000-8000-000000000002',
          code: 'HANDLING',
          name: 'Penanganan',
          valueType: 'SINGLE_SELECT',
        },
      },
      {
        id: TRACKING_ATTRIBUTE_ID,
        categoryId: CATEGORY_ID,
        label: 'Pelacakan Langsung',
        isRequired: false,
        isFilterable: true,
        sortOrder: 2,
        attributeType: {
          id: 'b1000000-0000-4000-8000-000000000003',
          code: 'LIVE_TRACKING',
          name: 'Pelacakan langsung',
          valueType: 'BOOLEAN',
        },
      },
    ],
  },
  {
    id: VENUE_CATEGORY_ID,
    name: 'Sewa Venue',
    slug: 'sewa-venue',
    description: 'Penyewaan ruang dan lokasi kegiatan.',
    durationUnit: 'day',
    status: 'ACTIVE',
    attributes: [],
  },
];

const assets = [
  {
    id: COURIER_ASSET_ID,
    ownerId: '10000000-0000-4000-8000-000000000004',
    categoryId: CATEGORY_ID,
    name: 'Secure Document Courier',
    description: 'Pengiriman dokumen sensitif dengan pelacakan langsung.',
    assetType: 'COURIER_SERVICE',
    status: 'ACTIVE',
    baseLocation: 'Jakarta Selatan',
    serviceArea: 'Jabodetabek',
    capacityValue: 80,
    capacityUnit: 'dokumen/hari',
    metadata: { imageUrl: '/images/marketplace/secure-document-courier.jpg' },
    createdAt: '2026-08-01T01:00:00.000Z',
    category: categories[0],
    owner: {
      id: '10000000-0000-4000-8000-000000000004',
      name: 'PT Logistik Aman',
      email: 'seller@logistik-aman.local',
      verificationStatus: 'VERIFIED',
      status: 'ACTIVE',
    },
    attributeValues: [
      {
        id: 'd1000000-0000-4000-8000-000000000001',
        assetId: COURIER_ASSET_ID,
        categoryAttributeId: CAPACITY_ATTRIBUTE_ID,
        value: 80,
        normalizedNumber: 80,
        categoryAttribute: categories[0].attributes[0],
      },
      {
        id: 'd1000000-0000-4000-8000-000000000002',
        assetId: COURIER_ASSET_ID,
        categoryAttributeId: HANDLING_ATTRIBUTE_ID,
        value: 'SECURE',
        normalizedText: 'secure',
        categoryAttribute: categories[0].attributes[1],
      },
      {
        id: 'd1000000-0000-4000-8000-000000000003',
        assetId: COURIER_ASSET_ID,
        categoryAttributeId: TRACKING_ATTRIBUTE_ID,
        value: true,
        normalizedBoolean: true,
        categoryAttribute: categories[0].attributes[2],
      },
    ],
  },
  {
    id: VENUE_ASSET_ID,
    ownerId: '10000000-0000-4000-8000-000000000005',
    categoryId: VENUE_CATEGORY_ID,
    name: 'Ruang Pertemuan Arunika',
    description: 'Ruang pertemuan untuk kegiatan perusahaan hingga 60 peserta.',
    assetType: 'WAREHOUSE',
    status: 'ACTIVE',
    baseLocation: 'Jakarta Pusat',
    serviceArea: 'DKI Jakarta',
    capacityValue: 60,
    capacityUnit: 'orang',
    metadata: { imageUrl: '/images/marketplace/warehouse-transit.jpg' },
    createdAt: '2026-08-01T02:00:00.000Z',
    category: categories[1],
    owner: {
      id: '10000000-0000-4000-8000-000000000005',
      name: 'Arunika Space',
      email: 'seller@arunika.local',
      verificationStatus: 'VERIFIED',
      status: 'ACTIVE',
    },
    attributeValues: [],
  },
];

const slots = [
  {
    id: '30000000-0000-4000-8000-000000000001',
    assetId: COURIER_ASSET_ID,
    status: 'AVAILABLE',
    startAt: '2099-08-28T01:00:00.000Z',
    endAt: '2099-08-28T05:00:00.000Z',
    priceAmount: 450000,
    currency: 'IDR',
  },
  {
    id: '30000000-0000-4000-8000-000000000002',
    assetId: VENUE_ASSET_ID,
    status: 'AVAILABLE',
    startAt: '2099-08-29T01:00:00.000Z',
    endAt: '2099-08-29T09:00:00.000Z',
    priceAmount: 1250000,
    currency: 'IDR',
  },
];

function apiResponse(data: unknown) {
  return { success: true, message: 'Catalog fixture retrieved', data };
}

function pageResult(items: unknown[]) {
  return { items, meta: { page: 1, limit: 100, total: items.length, totalPages: 1 } };
}

function catalogResult(url: URL) {
  const categoryId = url.searchParams.get('categoryId');
  const attributeFilters = JSON.parse(url.searchParams.get('attributeFilters') || '[]') as Array<{
    categoryAttributeId: string;
    min?: number;
    value?: string;
    boolean?: boolean;
  }>;
  const matchingAssets = assets.filter((asset) => {
    if (categoryId && asset.categoryId !== categoryId) return false;

    return attributeFilters.every((filter) => {
      const attribute = asset.attributeValues.find(
        (value) => value.categoryAttributeId === filter.categoryAttributeId,
      );
      if (!attribute) return false;
      if (filter.min !== undefined) return (attribute.normalizedNumber || 0) >= filter.min;
      if (filter.value !== undefined)
        return attribute.normalizedText === filter.value.toLowerCase();
      if (filter.boolean !== undefined) return attribute.normalizedBoolean === filter.boolean;
      return true;
    });
  });
  const matchingSlots = slots.filter((slot) =>
    matchingAssets.some((asset) => asset.id === slot.assetId),
  );

  return {
    items: matchingAssets.map((asset) => ({
      asset,
      slots: matchingSlots.filter((slot) => slot.assetId === asset.id),
    })),
    meta: {
      page: Number(url.searchParams.get('page') || 1),
      limit: Number(url.searchParams.get('limit') || 6),
      total: matchingAssets.length,
      totalPages: matchingAssets.length ? 1 : 0,
    },
    facets: {
      availableSlotCount: matchingSlots.length,
      verifiedListingCount: matchingAssets.length,
      locationCount: new Set(matchingAssets.map((asset) => asset.baseLocation)).size,
      categoryCounts: Object.fromEntries(
        categories.map((category) => [
          category.id,
          matchingAssets.filter((asset) => asset.categoryId === category.id).length,
        ]),
      ),
    },
  };
}

async function mockMarketplaceApi(page: Page): Promise<void> {
  let signedIn = false;
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.pathname.endsWith('/auth/login')) {
      signedIn = true;
      await page
        .context()
        .addCookies([
          { name: 'auction_session_hint', value: '1', url: page.url() || 'http://localhost:4300' },
        ]);
      await route.fulfill({
        json: apiResponse({
          user: buyer,
          tokens: { accessToken: 'catalog-access-token', refreshToken: 'catalog-refresh-token' },
        }),
      });
      return;
    }

    // A full navigation restores the session from the cookie-backed endpoint.
    if (url.pathname.endsWith('/auth/session')) {
      if (!signedIn) {
        await route.fulfill({ status: 401, json: { success: false, message: 'Guest fixture' } });
        return;
      }
      await route.fulfill({
        json: apiResponse({
          user: buyer,
          tokens: { accessToken: 'catalog-access-token', tokenType: 'Bearer' },
        }),
      });
      return;
    }

    if (url.pathname.endsWith('/users/me')) {
      await route.fulfill({ json: apiResponse(buyer) });
      return;
    }

    if (url.pathname.endsWith('/categories')) {
      await route.fulfill({ json: apiResponse(pageResult(categories)) });
      return;
    }

    if (url.pathname.endsWith('/rentals/catalog')) {
      await route.fulfill({ json: apiResponse(catalogResult(url)) });
      return;
    }

    if (url.pathname.endsWith('/wallet/me')) {
      await route.fulfill({
        json: apiResponse({
          id: '80000000-0000-4000-8000-000000000001',
          userId: buyer.id,
          balance: 2500000,
          currency: 'IDR',
          createdAt: '2026-08-01T01:00:00.000Z',
          updatedAt: '2026-08-01T01:00:00.000Z',
        }),
      });
      return;
    }

    await route.fulfill({ json: apiResponse(pageResult([])) });
  });
}

test('buyer filters the rental catalog using category-defined attributes', async ({
  page,
}, testInfo) => {
  await mockMarketplaceApi(page);
  await page.goto('/auth');
  const loginForm = page.locator('form.auth-form');
  await loginForm.getByLabel('Email').fill(buyer.email);
  await loginForm.getByLabel('Password').fill('ImaniPrima@2026');
  await loginForm.getByRole('button', { name: 'Masuk', exact: true }).click();

  await expect(page).toHaveURL(/\/peta$/);
  await page.goto('/rentals');
  await expect(page.locator('.category-card')).toHaveCount(categories.length + 1);
  await expect(page.getByLabel('Kategori').getByRole('button', { name: /Semua/ })).toHaveClass(
    /active/,
  );
  await expect(page.locator('article.listing-card')).toHaveCount(2);
  await expect(
    page.locator('article.listing-card').filter({ hasText: 'Ruang Pertemuan Arunika' }),
  ).toBeVisible();
  // The category is picked from the strip above the catalogue, not a filter select.
  await page
    .getByLabel('Kategori')
    .getByRole('button', { name: /Layanan Kurir/ })
    .click();
  if (testInfo.project.name.includes('mobile')) {
    await page.getByRole('button', { name: /^Filter/ }).click();
  }
  await expect(page.getByText('Spesifikasi Layanan Kurir')).toBeVisible();
  await page.getByLabel('Kapasitas Dokumen Harian minimum').fill('20');
  await page.getByLabel('Tingkat Penanganan').selectOption('SECURE');

  const filteredRequest = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/rentals/catalog') &&
      url.searchParams.get('categoryId') === CATEGORY_ID
    );
  });
  await page.getByRole('button', { name: 'Terapkan' }).click();

  const requestUrl = new URL((await filteredRequest).url());
  const attributeFilters = JSON.parse(
    requestUrl.searchParams.get('attributeFilters') || '[]',
  ) as Array<Record<string, unknown>>;
  expect(attributeFilters).toEqual([
    { categoryAttributeId: CAPACITY_ATTRIBUTE_ID, min: 20 },
    { categoryAttributeId: HANDLING_ATTRIBUTE_ID, value: 'SECURE' },
  ]);

  await expect(page.locator('article.listing-card')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Secure Document Courier' })).toBeVisible();
  await expect(page.getByText('3 filter aktif')).toBeVisible();
  if (!testInfo.project.name.includes('mobile')) {
    await expect(page.getByText('Kapasitas Dokumen Harian', { exact: true }).last()).toBeVisible();
    await expect(
      page.getByLabel('Katalog sewa').getByText('Secure', { exact: true }),
    ).toBeVisible();
  }

  const horizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(horizontalOverflow).toBeLessThanOrEqual(1);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('rental-catalog-filtered.png'),
    fullPage: true,
  });
});
