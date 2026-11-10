import { expect, Page, test } from '@playwright/test';

const PASSWORD = 'ImaniPrima@2026';
const LISTING_ID = '70000000-0000-4000-8000-000000000081';
const ACTIVE_LISTING_ID = '70000000-0000-4000-8000-000000000082';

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

function pendingListing() {
  return {
    id: LISTING_ID,
    ownerId: '20000000-0000-4000-8000-000000000071',
    categoryId: '60000000-0000-4000-8000-000000000071',
    name: 'Armada Kurir Korporat',
    description:
      'Layanan pengiriman dokumen sensitif menggunakan kendaraan tertutup dan bukti serah terima digital.',
    assetType: 'COURIER_SERVICE',
    status: 'PENDING_APPROVAL',
    baseLocation: 'Jakarta Selatan',
    serviceArea: 'Jabodetabek',
    capacityValue: 60,
    capacityUnit: 'dokumen/hari',
    metadata: {
      imageUrl: '/images/marketplace/courier-service.jpg',
    },
    terms: [
      'Dokumen harus sudah dikemas sebelum penjemputan.',
      'Perubahan jadwal dikonfirmasi paling lambat H-1.',
    ],
    media: [
      {
        id: '71000000-0000-4000-8000-000000000071',
        assetId: LISTING_ID,
        url: '/images/marketplace/courier-service.jpg',
        originalName: 'courier-service.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 128,
        sortOrder: 0,
        createdAt: '2026-07-28T03:05:00.000Z',
      },
      {
        id: '71000000-0000-4000-8000-000000000072',
        assetId: LISTING_ID,
        url: '/images/marketplace/warehouse-transit.jpg',
        originalName: 'warehouse-transit.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 140,
        sortOrder: 1,
        createdAt: '2026-07-28T03:06:00.000Z',
      },
    ],
    submittedAt: '2026-07-28T03:30:00.000Z',
    reviewerId: null,
    reviewedAt: null,
    reviewNote: null,
    createdAt: '2026-07-28T03:00:00.000Z',
    updatedAt: '2026-07-28T03:30:00.000Z',
    owner: {
      id: '20000000-0000-4000-8000-000000000071',
      name: 'PT Kurir Aman Nusantara',
      email: 'seller.kurir@example.com',
      verificationStatus: 'VERIFIED',
      status: 'ACTIVE',
    },
    reviewer: null,
    category: {
      id: '60000000-0000-4000-8000-000000000071',
      name: 'Layanan Kurir',
      slug: 'layanan-kurir',
      description: 'Pengiriman dokumen dan paket.',
      durationUnit: 'HOUR',
      status: 'ACTIVE',
    },
    attributeValues: [
      {
        id: '65000000-0000-4000-8000-000000000071',
        assetId: LISTING_ID,
        categoryAttributeId: '64000000-0000-4000-8000-000000000071',
        value: 'Van tertutup',
        normalizedText: 'van tertutup',
        normalizedNumber: null,
        normalizedBoolean: null,
        categoryAttribute: {
          id: '64000000-0000-4000-8000-000000000071',
          categoryId: '60000000-0000-4000-8000-000000000071',
          attributeTypeId: '63000000-0000-4000-8000-000000000071',
          label: 'Jenis kendaraan',
          isRequired: true,
          isFilterable: true,
          sortOrder: 1,
          options: null,
          validation: null,
          attributeType: {
            id: '63000000-0000-4000-8000-000000000071',
            code: 'SHORT_TEXT',
            name: 'Teks singkat',
            valueType: 'TEXT',
          },
        },
      },
      {
        id: '65000000-0000-4000-8000-000000000072',
        assetId: LISTING_ID,
        categoryAttributeId: '64000000-0000-4000-8000-000000000072',
        value: true,
        normalizedText: null,
        normalizedNumber: null,
        normalizedBoolean: true,
        categoryAttribute: {
          id: '64000000-0000-4000-8000-000000000072',
          categoryId: '60000000-0000-4000-8000-000000000071',
          attributeTypeId: '63000000-0000-4000-8000-000000000072',
          label: 'Pelacakan langsung',
          isRequired: false,
          isFilterable: true,
          sortOrder: 2,
          options: null,
          validation: null,
          attributeType: {
            id: '63000000-0000-4000-8000-000000000072',
            code: 'BOOLEAN',
            name: 'Ya atau tidak',
            valueType: 'BOOLEAN',
          },
        },
      },
    ],
  };
}

function activeListing() {
  return {
    ...pendingListing(),
    id: ACTIVE_LISTING_ID,
    name: 'Gudang Transit Dokumen',
    assetType: 'WAREHOUSE',
    status: 'ACTIVE',
    metadata: {
      imageUrl: '/images/marketplace/warehouse-transit.jpg',
    },
    reviewNote: 'Informasi dan media listing lengkap.',
    reviewerId: '30000000-0000-4000-8000-000000000001',
    reviewedAt: '2026-07-27T08:30:00.000Z',
    submittedAt: '2026-07-27T07:30:00.000Z',
    reviewer: {
      id: '30000000-0000-4000-8000-000000000001',
      name: 'Admin Demo 1',
      email: 'admin1@imaniprima.local',
      verificationStatus: 'VERIFIED',
      status: 'ACTIVE',
    },
  };
}

async function loginAsAdmin(page: Page): Promise<void> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill('admin1@imaniprima.local');
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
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
          width: Math.round(bounds.width),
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

test('admin inspects category details and approves a submitted listing', async ({
  page,
}, testInfo) => {
  const assets = [pendingListing(), activeListing()];
  let reviewPayload: Record<string, unknown> | null = null;

  await page.route('**/api/v1/assets?**', (route) =>
    route.fulfill({ json: apiData(pageData(assets)) }),
  );
  await page.route(`**/api/v1/assets/${LISTING_ID}/review`, async (route) => {
    reviewPayload = route.request().postDataJSON() as Record<string, unknown>;
    const reviewed = {
      ...pendingListing(),
      status: 'ACTIVE',
      reviewNote: reviewPayload['reviewNote'],
      reviewerId: '30000000-0000-4000-8000-000000000001',
      reviewedAt: '2026-07-28T04:15:00.000Z',
      updatedAt: '2026-07-28T04:15:00.000Z',
      reviewer: {
        id: '30000000-0000-4000-8000-000000000001',
        name: 'Admin Demo 1',
        email: 'admin1@imaniprima.local',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE',
      },
    };
    const index = assets.findIndex((asset) => asset.id === LISTING_ID);
    assets.splice(index, 1, reviewed);
    await route.fulfill({ json: apiData(reviewed) });
  });

  await loginAsAdmin(page);
  await page.goto('/admin/listings', { waitUntil: 'domcontentloaded' });

  await expect(page.getByRole('heading', { name: 'Review listing', exact: true })).toBeVisible();
  // Phones show the queue first; tapping an item opens its detail.
  if (testInfo.project.name.startsWith('mobile')) {
    await page.getByRole('button', { name: /^Armada Kurir Korporat/ }).click();
  }
  await expect(page.getByRole('heading', { name: 'Armada Kurir Korporat' })).toBeVisible();
  await expect(
    page.getByRole('article').getByText('PT Kurir Aman Nusantara', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Jenis kendaraan')).toBeVisible();
  await expect(page.getByText('Van tertutup')).toBeVisible();
  await expect(page.getByText('Pelacakan langsung')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Ketentuan seller' })).toBeVisible();
  await expect(page.getByText('Dokumen harus sudah dikemas sebelum penjemputan.')).toBeVisible();
  await expect(page.getByText('2 ketentuan', { exact: true })).toBeVisible();
  await expect(page.getByText('Seller terverifikasi')).toBeVisible();
  // The count sits on the queue item, which phones hide while the detail is open.
  if (!testInfo.project.name.startsWith('mobile')) {
    await expect(page.getByText('4/4 kontrol', { exact: true })).toBeVisible();
  }
  await expect(page.getByText('Seluruh kontrol awal sudah lolos')).toBeVisible();
  await expect(page.getByRole('article').getByText('Aktif', { exact: true })).toBeVisible();
  await expect(page.getByRole('article').getByText('Jam', { exact: true })).toBeVisible();

  const listingImage = page.getByRole('img', {
    name: 'Armada Kurir Korporat',
    exact: true,
  });
  await expect(listingImage).toBeVisible();
  await expect
    .poll(() => listingImage.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  await expect(page.getByText('Foto 1 dari 2')).toBeVisible();
  await page.getByRole('button', { name: 'Tampilkan foto 2' }).click();
  await expect(page.getByText('Foto 2 dari 2')).toBeVisible();
  await expect(listingImage).toHaveAttribute('src', /warehouse-transit\.jpg$/);
  await expectNoHorizontalOverflow(page);

  await page.getByRole('button', { name: 'Perbesar foto listing' }).click();
  const mediaInspector = page.getByRole('dialog');
  await expect(mediaInspector).toBeVisible();
  await expect(
    mediaInspector.getByRole('heading', { name: 'warehouse-transit.jpg' }),
  ).toBeVisible();
  await mediaInspector.getByRole('button', { name: 'Foto sebelumnya' }).click();
  await expect(mediaInspector.getByRole('heading', { name: 'courier-service.jpg' })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('admin-listing-media-inspector.png'),
  });
  await mediaInspector.getByRole('button', { name: 'Tutup pratinjau foto' }).click();
  await expect(mediaInspector).toBeHidden();

  await page.getByRole('button', { name: 'Tolak', exact: true }).click();
  await expect(page.getByText(/Tuliskan alasan penolakan/)).toBeVisible();

  await page
    .getByLabel('Catatan untuk seller')
    .fill('Informasi layanan, atribut kategori, dan media sudah lengkap.');
  await page.getByRole('button', { name: 'Setujui listing' }).click();
  await expect(page.getByText('Tayangkan listing ini?')).toBeVisible();

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('admin-listing-confirmation.png'),
    fullPage: true,
  });

  await page.getByRole('button', { name: 'Konfirmasi tayangkan' }).click();
  await expect(
    page.getByText('Listing Armada Kurir Korporat telah disetujui dan sekarang aktif.'),
  ).toBeVisible();
  expect(reviewPayload).toEqual({
    decision: 'APPROVE',
    reviewNote: 'Informasi layanan, atribut kategori, dan media sudah lengkap.',
  });

  await page.getByRole('tab', { name: /Aktif/ }).click();
  if (testInfo.project.name.startsWith('mobile')) {
    await page.getByRole('button', { name: /^Armada Kurir Korporat/ }).click();
  }
  await expect(page.getByRole('heading', { name: 'Armada Kurir Korporat' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Hasil review' })).toBeVisible();
  await expect(
    page.getByText('Informasi layanan, atribut kategori, dan media sudah lengkap.'),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('admin-listing-approved.png'),
    fullPage: true,
  });
});
