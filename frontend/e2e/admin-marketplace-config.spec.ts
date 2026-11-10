import { expect, Page, test } from '@playwright/test';

const PASSWORD = 'ImaniPrima@2026';
const CATEGORY_ID = '60000000-0000-4000-8000-000000000081';
const NUMBER_TYPE_ID = '61000000-0000-4000-8000-000000000081';
const SELECT_TYPE_ID = '61000000-0000-4000-8000-000000000082';
const CREATED_ATTRIBUTE_ID = '63000000-0000-4000-8000-000000000083';

function apiData<T>(data: T) {
  return { success: true, message: 'OK', data };
}

function pageData<T>(items: T[]) {
  return {
    items,
    meta: {
      page: 1,
      limit: 100,
      total: items.length,
      totalPages: items.length ? 1 : 0,
    },
  };
}

function marketplaceConfig() {
  return {
    id: '62000000-0000-4000-8000-000000000081',
    listingApprovalRequired: true,
    sellerKybRequired: true,
    buyerKycRequired: false,
    buyerKycThresholdAmount: 5000000,
    marketplaceMode: 'MULTI_SELLER',
    defaultCurrency: 'IDR',
    paymentSimulationMode: 'WALLET',
    createdAt: '2026-07-28T01:00:00.000Z',
    updatedAt: '2026-07-28T01:00:00.000Z',
  };
}

function attributeTypes() {
  return [
    {
      id: NUMBER_TYPE_ID,
      code: 'NUMERIC_SPEC',
      name: 'Numeric Spec',
      valueType: 'NUMBER',
      description: 'Numeric specification such as capacity or maximum load.',
      configSchema: null,
      isActive: true,
    },
    {
      id: SELECT_TYPE_ID,
      code: 'SINGLE_SELECT_SPEC',
      name: 'Single Select Spec',
      valueType: 'SINGLE_SELECT',
      description: 'Single option selected from category-defined options.',
      configSchema: null,
      isActive: true,
    },
  ];
}

function categories() {
  const [numberType, selectType] = attributeTypes();

  return [
    {
      id: CATEGORY_ID,
      name: 'Sewa Peralatan',
      slug: 'equipment-rental',
      description: 'Kategori konfigurabel untuk penyewaan peralatan.',
      durationUnit: 'day',
      status: 'ACTIVE',
      createdAt: '2026-07-28T01:00:00.000Z',
      updatedAt: '2026-07-28T01:00:00.000Z',
      attributes: [
        {
          id: '63000000-0000-4000-8000-000000000081',
          categoryId: CATEGORY_ID,
          attributeTypeId: NUMBER_TYPE_ID,
          label: 'Beban Maksimum',
          isRequired: true,
          isFilterable: true,
          isActive: true,
          options: null,
          validation: { min: 0 },
          sortOrder: 0,
          usage: {
            listingValues: 2,
            jobRequestValues: 1,
            total: 3,
          },
          attributeType: numberType,
        },
        {
          id: '63000000-0000-4000-8000-000000000082',
          categoryId: CATEGORY_ID,
          attributeTypeId: SELECT_TYPE_ID,
          label: 'Kondisi Peralatan',
          isRequired: true,
          isFilterable: true,
          isActive: true,
          options: { values: ['NEW', 'GOOD', 'FAIR'] },
          validation: null,
          sortOrder: 1,
          usage: {
            listingValues: 0,
            jobRequestValues: 0,
            total: 0,
          },
          attributeType: selectType,
        },
      ],
    },
    {
      id: '60000000-0000-4000-8000-000000000082',
      name: 'Sewa Venue',
      slug: 'venue-rental',
      description: 'Kategori konfigurabel untuk penyewaan venue.',
      durationUnit: 'day',
      status: 'ACTIVE',
      createdAt: '2026-07-27T01:00:00.000Z',
      updatedAt: '2026-07-27T01:00:00.000Z',
      attributes: [],
    },
  ];
}

async function loginAsAdmin(page: Page): Promise<void> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill('admin1@imaniprima.local');
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

async function mockConfigWorkspace(page: Page): Promise<void> {
  await page.route('**/api/v1/marketplace-config', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: apiData(marketplaceConfig()) });
      return;
    }

    const payload = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      json: apiData({
        ...marketplaceConfig(),
        ...payload,
        updatedAt: '2026-07-28T05:00:00.000Z',
      }),
    });
  });
  await page.route('**/api/v1/categories?**', (route) =>
    route.fulfill({ json: apiData(pageData(categories())) }),
  );
  await page.route('**/api/v1/attribute-types?**', (route) =>
    route.fulfill({ json: apiData(attributeTypes()) }),
  );
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const layout = await page.evaluate(() => {
    const viewportWidth = document.documentElement.clientWidth;
    const offenders = Array.from(document.querySelectorAll<HTMLElement>('body *'))
      .map((element) => {
        const bounds = element.getBoundingClientRect();
        return {
          element: `${element.tagName.toLowerCase()}.${element.className}`,
          left: Math.round(bounds.left),
          right: Math.round(bounds.right),
        };
      })
      .filter((bounds) => bounds.left < -1 || bounds.right > viewportWidth + 1)
      .slice(0, 8);

    return {
      overflow: document.documentElement.scrollWidth - viewportWidth,
      offenders,
    };
  });

  expect(layout.overflow, JSON.stringify(layout.offenders)).toBeLessThanOrEqual(1);
}

test('admin updates marketplace transaction policies', async ({ page }, testInfo) => {
  let updatePayload: Record<string, unknown> | null = null;
  await mockConfigWorkspace(page);
  await page.unroute('**/api/v1/marketplace-config');
  await page.route('**/api/v1/marketplace-config', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: apiData(marketplaceConfig()) });
      return;
    }

    updatePayload = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      json: apiData({
        ...marketplaceConfig(),
        ...updatePayload,
        updatedAt: '2026-07-28T05:00:00.000Z',
      }),
    });
  });

  await loginAsAdmin(page);
  await page.goto('/admin/configuration');

  await expect(page.getByRole('heading', { name: 'Konfigurasi marketplace' })).toBeVisible();
  await expect(page.getByText('Multi seller', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('KYB wajib untuk seller', { exact: true })).toBeVisible();
  await page.getByText('Persetujuan listing oleh Admin', { exact: true }).click();
  await page.getByText('KYC wajib untuk seluruh buyer', { exact: true }).click();
  await page.getByRole('button', { name: 'Tandai dibayar', exact: true }).click();
  await page.getByLabel('Batas nominal KYC buyer').fill('7500000');

  await expect(page.getByText('Ada perubahan')).toBeVisible();
  await page.getByRole('button', { name: 'Simpan kebijakan' }).click();
  await expect(page.getByText('Kebijakan marketplace berhasil disimpan.')).toBeVisible();
  expect(updatePayload).toEqual({
    listingApprovalRequired: false,
    buyerKycRequired: true,
    buyerKycThresholdAmount: 7500000,
    paymentSimulationMode: 'MARK_AS_PAID',
  });
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('admin-marketplace-policies.png'),
    fullPage: true,
  });
});

test('admin composes category attributes and confirms category archival', async ({
  page,
}, testInfo) => {
  let attributePayload: Record<string, unknown> | null = null;
  let attributeStatusPayload: Record<string, unknown> | null = null;
  await mockConfigWorkspace(page);
  await page.route(`**/api/v1/categories/${CATEGORY_ID}/attributes`, async (route) => {
    attributePayload = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      json: apiData({
        id: CREATED_ATTRIBUTE_ID,
        categoryId: CATEGORY_ID,
        ...attributePayload,
        isActive: true,
        usage: {
          listingValues: 0,
          jobRequestValues: 0,
          total: 0,
        },
        createdAt: '2026-07-28T05:15:00.000Z',
        updatedAt: '2026-07-28T05:15:00.000Z',
        attributeType: attributeTypes()[1],
      }),
    });
  });
  await page.route(
    `**/api/v1/categories/${CATEGORY_ID}/attributes/${CREATED_ATTRIBUTE_ID}`,
    async (route) => {
      attributeStatusPayload = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        json: apiData({
          id: CREATED_ATTRIBUTE_ID,
          categoryId: CATEGORY_ID,
          ...attributePayload,
          ...attributeStatusPayload,
          usage: {
            listingValues: 0,
            jobRequestValues: 0,
            total: 0,
          },
          createdAt: '2026-07-28T05:15:00.000Z',
          updatedAt: '2026-07-28T05:18:00.000Z',
          attributeType: attributeTypes()[1],
        }),
      });
    },
  );
  await page.route(`**/api/v1/categories/${CATEGORY_ID}/archive`, (route) =>
    route.fulfill({
      json: apiData({
        ...categories()[0],
        status: 'ARCHIVED',
        updatedAt: '2026-07-28T05:20:00.000Z',
      }),
    }),
  );

  await loginAsAdmin(page);
  await page.goto('/admin/configuration');
  await page.getByRole('tab', { name: 'Kategori & atribut' }).click();

  await expect(page.getByRole('heading', { name: 'Kategori & atribut' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sewa Peralatan' })).toBeVisible();
  await expect(page.getByText('Kondisi Peralatan', { exact: true })).toBeVisible();
  await expect(page.getByText('NEW', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Tambah atribut' }).click();
  await page.getByLabel('Tipe atribut').selectOption(SELECT_TYPE_ID);
  await page.getByLabel('Label untuk pengguna').fill('Tingkat Kesiapan');
  await page.getByLabel('Wajib diisi').check();
  await page.getByLabel('Dapat difilter').check();
  await page.getByLabel('Pilihan nilai').fill('READY, INSPECTION, MAINTENANCE');
  await page.getByRole('button', { name: 'Simpan atribut' }).click();

  await expect(page.getByText('Atribut Tingkat Kesiapan berhasil ditambahkan.')).toBeVisible();
  await expect(page.getByText('Tingkat Kesiapan', { exact: true })).toBeVisible();
  expect(attributePayload).toEqual({
    attributeTypeId: SELECT_TYPE_ID,
    label: 'Tingkat Kesiapan',
    isRequired: true,
    isFilterable: true,
    options: { values: ['READY', 'INSPECTION', 'MAINTENANCE'] },
    validation: null,
    sortOrder: 2,
  });

  await page.getByRole('button', { name: 'Nonaktifkan atribut Tingkat Kesiapan' }).click();
  await expect(
    page.getByRole('heading', { name: 'Nonaktifkan atribut Tingkat Kesiapan?' }),
  ).toBeVisible();
  await expect(
    page.getByText(/Data pada listing dan job request lama tetap tersimpan/),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Konfirmasi nonaktifkan' }).click();

  expect(attributeStatusPayload).toEqual({
    isActive: false,
  });
  await expect(
    page.getByText('Atribut Tingkat Kesiapan berhasil dinonaktifkan tanpa menghapus data lama.'),
  ).toBeVisible();
  await expect(
    page.locator('.attribute-row.inactive', {
      has: page.getByText('Tingkat Kesiapan', { exact: true }),
    }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Arsipkan kategori' }).click();
  await expect(page.getByRole('heading', { name: 'Arsipkan kategori?' })).toBeVisible();
  await expect(page.getByText(/tidak lagi tersedia untuk listing baru/)).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('admin-category-archive-confirmation.png'),
    fullPage: true,
  });

  await page.getByRole('button', { name: 'Konfirmasi arsipkan' }).click();
  await expect(page.getByText('Kategori Sewa Peralatan berhasil diarsipkan.')).toBeVisible();
  await expect(page.locator('.status-badge', { hasText: 'Diarsipkan' })).toBeVisible();

  await page.getByRole('tab', { name: 'Pustaka tipe' }).click();
  await expect(page.getByRole('heading', { name: 'Pustaka tipe atribut' })).toBeVisible();
  await expect(page.getByText('Pilihan tunggal', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('SINGLE_SELECT_SPEC')).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('admin-attribute-type-registry.png'),
    fullPage: true,
  });
});
