import { expect, Page, test } from '@playwright/test';

const auctionId = '50000000-0000-4000-8000-000000000099';
const requestId = '40000000-0000-4000-8000-000000000099';
const assetId = '20000000-0000-4000-8000-000000000099';
const categoryId = 'c0000000-0000-4000-8000-000000000099';
const categoryAttributeId = 'd0000000-0000-4000-8000-000000000099';

function pageResult(items: unknown[]) {
  return {
    success: true,
    message: 'OK',
    data: {
      items,
      meta: { page: 1, limit: 50, total: items.length, totalPages: items.length ? 1 : 0 },
    },
  };
}

function apiData(data: unknown) {
  return { success: true, message: 'OK', data };
}

function opportunityResult(auction: unknown) {
  return apiData({
    items: [{ auction, eligibleListingCount: 1 }],
    meta: { page: 1, limit: 6, total: 1, totalPages: 1 },
    facets: { all: 1, matched: 1, urgent: 0 },
  });
}

async function loginAsSeller(page: Page, email = 'vendor1@imaniprima.local'): Promise<void> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');

  await form.getByLabel('Email').fill(email);
  await form.getByLabel('Password').fill('ImaniPrima@2026');
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/assets$/);
}

async function mockSellerOpportunity(page: Page): Promise<void> {
  const now = Date.now();
  const auctionStart = new Date(now - 3_600_000).toISOString();
  const auctionEnd = new Date(now + 48 * 3_600_000).toISOString();
  const requestStart = new Date(now + 72 * 3_600_000).toISOString();
  const requestEnd = new Date(now + 80 * 3_600_000).toISOString();
  const availabilityStart = new Date(now + 70 * 3_600_000).toISOString();
  const availabilityEnd = new Date(now + 82 * 3_600_000).toISOString();

  const category = {
    id: categoryId,
    name: 'Courier Service',
    slug: 'courier-service',
    description: 'Layanan kurir dokumen',
    durationUnit: 'day',
    status: 'ACTIVE',
  };
  const categoryAttribute = {
    id: categoryAttributeId,
    categoryId,
    attributeTypeId: 'b0000000-0000-4000-8000-000000000099',
    label: 'Daily Document Capacity',
    isRequired: true,
    isFilterable: true,
    sortOrder: 0,
    attributeType: {
      id: 'b0000000-0000-4000-8000-000000000099',
      code: 'NUMERIC_SPEC',
      name: 'Numeric Spec',
      valueType: 'NUMBER',
    },
  };
  const serviceRequest = {
    id: requestId,
    buyerId: '70000000-0000-4000-8000-000000000099',
    categoryId,
    requestType: 'COURIER_SERVICE',
    title: 'Pengiriman dokumen kontrak regional',
    description: 'Pengambilan dokumen dari kantor pusat untuk dikirimkan pada hari yang sama.',
    originLocation: 'Jakarta Selatan',
    destinationLocation: 'Jakarta Pusat',
    startAt: requestStart,
    endAt: requestEnd,
    maxBudget: 500000,
    currency: 'IDR',
    status: 'ON_AUCTION',
    createdAt: new Date(now - 24 * 3_600_000).toISOString(),
    buyer: {
      id: '70000000-0000-4000-8000-000000000099',
      name: 'PT Buyer Regional',
      email: 'buyer-regional@example.test',
      verificationStatus: 'VERIFIED',
    },
    category,
    requestedAttributeValues: [
      {
        id: '90000000-0000-4000-8000-000000000099',
        serviceRequestId: requestId,
        categoryAttributeId,
        value: 20,
        normalizedNumber: 20,
        categoryAttribute,
      },
    ],
  };
  const auction = {
    id: auctionId,
    creatorId: serviceRequest.buyerId,
    serviceRequestId: requestId,
    title: 'Reverse Auction Pengiriman Dokumen Regional',
    description: 'Pengadaan layanan pengiriman dokumen.',
    auctionType: 'REVERSE',
    status: 'OPEN',
    startAt: auctionStart,
    endAt: auctionEnd,
    startingPrice: 500000,
    bidStepAmount: 10000,
    currency: 'IDR',
    serviceRequest,
    creator: serviceRequest.buyer,
  };
  const asset = {
    id: assetId,
    ownerId: '324e6037-fc41-4260-8d79-701b73f521ef',
    categoryId,
    name: 'Secure Document Courier Fleet',
    description: 'Kurir dokumen sensitif area Jabodetabek.',
    assetType: 'COURIER_SERVICE',
    status: 'ACTIVE',
    baseLocation: 'Jakarta Selatan',
    serviceArea: 'DKI Jakarta',
    createdAt: new Date(now - 7 * 86_400_000).toISOString(),
    category,
    attributeValues: [
      {
        id: 'a0000000-0000-4000-8000-000000000099',
        assetId,
        categoryAttributeId,
        value: 40,
        normalizedNumber: 40,
        categoryAttribute,
      },
    ],
  };
  const bid = {
    id: '60000000-0000-4000-8000-000000000099',
    auctionId,
    bidderId: asset.ownerId,
    assetId,
    amount: 430000,
    currency: 'IDR',
    status: 'ACTIVE',
    notes: 'Termasuk pengambilan dan pengantaran.',
    submittedAt: new Date(now - 30 * 60_000).toISOString(),
    auction,
    asset,
  };

  await page.route('**/api/v1/auctions/opportunities?*', (route) =>
    route.fulfill({ json: opportunityResult(auction) }),
  );
  await page.route(`**/api/v1/auctions/${auctionId}`, (route) =>
    route.fulfill({ json: apiData(auction) }),
  );
  await page.route('**/api/v1/bids/me?*', (route) => route.fulfill({ json: pageResult([bid]) }));
  await page.route('**/api/v1/assets/me?*', (route) =>
    route.fulfill({ json: pageResult([asset]) }),
  );
  await page.route(`**/api/v1/assets/${assetId}/availabilities?*`, (route) =>
    route.fulfill({
      json: pageResult([
        {
          id: '30000000-0000-4000-8000-000000000099',
          assetId,
          status: 'AVAILABLE',
          startAt: availabilityStart,
          endAt: availabilityEnd,
          priceAmount: 450000,
          currency: 'IDR',
        },
      ]),
    }),
  );
  let createBidAttempts = 0;
  await page.route('**/api/v1/bids', async (route) => {
    const payload = route.request().postDataJSON() as {
      auctionId: string;
      assetId: string;
      amount: number;
      currency: string;
      notes?: string;
    };
    expect(payload.auctionId).toBe(auctionId);
    expect(payload.assetId).toBe(assetId);
    createBidAttempts += 1;
    if (createBidAttempts === 1) {
      await route.fulfill({
        status: 503,
        json: { success: false, message: 'Penawaran sedang tidak dapat dikirim.' },
      });
      return;
    }
    await route.fulfill({
      json: apiData({
        ...bid,
        id: '60000000-0000-4000-8000-000000000100',
        amount: payload.amount,
        notes: payload.notes,
        submittedAt: new Date().toISOString(),
      }),
    });
  });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

async function capture(page: Page, path: string, fullPage = true): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(200);
  await page.screenshot({ path, fullPage });
}

test('seeded seller can paginate and filter matched opportunities', async ({ page }, testInfo) => {
  await loginAsSeller(page, 'vendor2@imaniprima.local');
  await page.goto('/seller/requests');

  await expect(page.getByRole('heading', { name: /Temukan kebutuhan/ })).toBeVisible();
  await expect(page.locator('article.opportunity-card')).toHaveCount(6);
  await expect(page.getByText('Menampilkan 6 dari 7 peluang layanan')).toBeVisible();
  await page.getByRole('button', { name: 'Muat 1 peluang lagi' }).click();
  await expect(page.locator('article.opportunity-card')).toHaveCount(7);

  await page.getByRole('button', { name: /Cocok untuk saya/ }).click();
  await expect(page.locator('article.opportunity-card')).toHaveCount(1);
  await expect(page.getByText('1 listing siap')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-opportunities-matched.png'));

  await page.getByRole('tab', { name: /Penawaran saya/ }).click();
  await expect(page.locator('article.bid-row')).toHaveCount(5);
  await expect(page.getByText('Menampilkan 5 dari 6 penawaran')).toBeVisible();
  await page.getByRole('button', { name: 'Muat 1 penawaran lagi' }).click();
  await expect(page.locator('article.bid-row')).toHaveCount(6);
  await page.getByRole('searchbox', { name: 'Cari riwayat penawaran' }).fill('sertifikat');
  await expect(page.locator('article.bid-row')).toHaveCount(1);
  await expect(page.getByText('Lelang Balik Distribusi Sertifikat Nasional')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-bid-history-filtered.png'));
});

test('seller can browse a matched request and prepare a reverse-auction bid', async ({
  page,
}, testInfo) => {
  await loginAsSeller(page);
  await mockSellerOpportunity(page);
  await page.goto('/seller/requests');

  await expect(
    page.getByRole('heading', { name: 'Temukan kebutuhan yang cocok untuk layanan Anda' }),
  ).toBeVisible();
  await expect(page.getByRole('tab', { name: /Kebutuhan terbuka/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Cocok untuk saya/ })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Pengiriman dokumen kontrak regional', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('1 listing siap')).toBeVisible();
  await expect(page.getByText('Bid aktif IDR 430.000')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-request-list.png'));

  await page.getByRole('link', { name: 'Tinjau kebutuhan' }).click();
  await expect(page).toHaveURL(new RegExp(`/seller/requests/${auctionId}$`));
  await expect(page.getByText('Daily Document Capacity')).toBeVisible();
  await expect(page.getByText('1 siap', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ajukan penawaran' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-request-detail.png'));

  await page.getByRole('button', { name: 'Ajukan penawaran' }).click();
  await expect(page).toHaveURL(new RegExp(`/seller/requests/${auctionId}/bid$`));
  await expect(
    page.getByRole('heading', { name: 'Ajukan penawaran layanan', exact: true }),
  ).toBeVisible();
  const composer = page.locator('form.bid-composer');
  await expect(composer.getByLabel('Listing layanan')).toHaveValue(assetId);
  await expect(composer.getByLabel('Nilai penawaran')).toHaveValue('420000');
  await expect(page.getByText('Ringkasan penawaran')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-bid-composer.png'));

  await composer.getByLabel('Nilai penawaran').fill('500001');
  await composer.getByRole('button', { name: 'Kirim penawaran' }).click();
  await expect(composer.getByRole('alert')).toContainText(
    'Periksa listing dan nilai penawaran sebelum dikirim.',
  );
  await expect(composer.getByText('Masukkan nilai yang valid')).toBeVisible();
  await expect(page.getByText('Di atas anggaran')).toBeVisible();
  await expect(page.getByText('IDR 1', { exact: true })).toBeVisible();
  await capture(page, testInfo.outputPath('seller-bid-validation.png'));
  await composer.getByLabel('Nilai penawaran').fill('420000');
  await composer.getByLabel('Catatan untuk buyer').fill('Armada dan jadwal sudah disiapkan.');
  await composer.getByRole('button', { name: 'Kirim penawaran' }).click();
  await expect(composer.getByRole('alert')).toContainText('Penawaran sedang tidak dapat dikirim.');
  await expect(page).toHaveURL(new RegExp(`/seller/requests/${auctionId}/bid$`));
  await composer.getByRole('button', { name: 'Kirim penawaran' }).click();
  await expect(
    page.getByRole('heading', { name: 'Buyer sudah menerima penawaran Anda' }),
  ).toBeVisible();
  await expect(page.getByText('Penawaran berhasil dikirim kepada buyer.')).toBeVisible();
  await capture(page, testInfo.outputPath('seller-bid-success.png'));

  await page.getByRole('link', { name: 'Kembali ke detail' }).click();
  await expect(page).toHaveURL(new RegExp(`/seller/requests/${auctionId}$`));
  await page.getByRole('link', { name: 'Kembali ke permintaan buyer' }).click();

  await page.getByRole('tab', { name: /Penawaran saya/ }).click();
  await expect(page.getByText('IDR 430.000')).toBeVisible();
  await expect(page.getByText('Aktif', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tarik', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Tarik', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Tarik sekarang' })).toBeVisible();
  await page.getByRole('button', { name: 'Batal' }).click();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-bid-history.png'));
});
