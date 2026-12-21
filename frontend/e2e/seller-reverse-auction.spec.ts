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
  // Seeded ids differ per database, so the bid belongs to whoever is signed in.
  const sellerId = await page.evaluate(
    () => JSON.parse(localStorage.getItem('auction_session_user') || '{}').id as string,
  );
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
    ownerId: sellerId,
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
  await page.route('**/api/v1/bids?*', (route) => route.fulfill({ json: pageResult([bid]) }));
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

  await expect(page.getByRole('heading', { name: 'Kebutuhan Buyer' })).toBeVisible();
  // BR-19: "Kategori saya" is active by default and matches by category relevance.
  await expect(page.getByRole('button', { name: /Kategori saya/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // The next batch loads by itself once the end of the list scrolls into view.
  await page.locator('article.opportunity-card').nth(5).scrollIntoViewIfNeeded();
  await expect(page.locator('article.opportunity-card')).toHaveCount(7);
  await expect(page.locator('article.opportunity-card .card-readiness.ready')).toHaveCount(7);

  await page.getByRole('button', { name: /^Semua\s/ }).click();
  await expect(page.locator('article.opportunity-card')).toHaveCount(6);
  await page.getByRole('button', { name: /Kategori saya/ }).click();
  await expect(page.locator('article.opportunity-card')).toHaveCount(6);
  await expect(page.locator('article.opportunity-card .card-readiness.ready')).toHaveCount(6);
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-opportunities-matched.png'));

  await page.getByRole('tab', { name: /Penawaran saya/ }).click();
  await page.locator('article.bid-row').nth(4).scrollIntoViewIfNeeded();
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

  await expect(page.getByRole('heading', { name: 'Kebutuhan Buyer' })).toBeVisible();
  await expect(page.getByRole('tab', { name: /Kebutuhan terbuka/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Kategori saya/ })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Pengiriman dokumen kontrak regional', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('1 produk dalam kategori ini')).toBeVisible();
  await expect(page.getByText('Bid aktif Rp430.000')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-request-list.png'));

  await page.getByRole('link', { name: 'Tinjau kebutuhan' }).click();
  await expect(page).toHaveURL(new RegExp(`/seller/requests/${auctionId}$`));
  await expect(page.getByText('Daily Document Capacity')).toBeVisible();
  await expect(page.getByText('1 bisa dipakai', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ajukan penawaran' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-request-detail.png'));

  await page.getByRole('button', { name: 'Ajukan penawaran' }).click();
  await expect(page).toHaveURL(new RegExp(`/seller/requests/${auctionId}/bid$`));
  // The Seller already has an active Rp430.000 offer on this listing, so the form revises it
  // (one active offer per Seller per listing, business decision 2026-11-11).
  await expect(page.getByRole('heading', { name: 'Revisi penawaran', exact: true })).toBeVisible();
  const composer = page.getByRole('dialog', { name: 'Revisi penawaran' });
  await expect(composer.getByLabel('Produk yang ditawarkan')).toHaveValue(assetId);
  await expect(composer.getByLabel('Total harga penawaran')).toHaveValue('430.000');
  await expect(composer.locator('.offer-price-basis')).toContainText('Total untuk 1 unit');
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-bid-composer.png'));

  await composer.getByRole('checkbox', { name: /^Saya memastikan/ }).check();
  await composer.getByLabel('Total harga penawaran').fill('500001');
  await composer.getByRole('button', { name: 'Kirim revisi' }).click();
  await expect(composer.getByText('Masukkan harga total yang valid.')).toBeVisible();
  await capture(page, testInfo.outputPath('seller-bid-validation.png'));
  await composer.getByLabel('Total harga penawaran').fill('420000');
  await composer.getByLabel('Catatan penawaran').fill('Armada dan jadwal sudah disiapkan.');
  await composer.getByRole('button', { name: 'Kirim revisi' }).click();
  await expect(composer.getByRole('alert')).toContainText('Penawaran sedang tidak dapat dikirim.');
  await expect(page).toHaveURL(new RegExp(`/seller/requests/${auctionId}/bid$`));
  await composer.getByRole('button', { name: 'Kirim revisi' }).click();
  await expect(composer).not.toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: 'Penawaran berhasil dikirim' }),
  ).toBeVisible();
  await capture(page, testInfo.outputPath('seller-bid-success.png'));

  await page.getByRole('link', { name: 'Kembali ke peluang' }).click();

  await page.getByRole('tab', { name: /Penawaran saya/ }).click();
  await expect(page.getByText('Rp430.000')).toBeVisible();
  await expect(page.getByText('Aktif', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tarik', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Tarik', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Tarik sekarang' })).toBeVisible();
  await page.getByRole('button', { name: 'Batal' }).click();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-bid-history.png'));
});
