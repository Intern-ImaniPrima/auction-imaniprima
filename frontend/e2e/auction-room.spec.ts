import { expect, Page, test } from '@playwright/test';

const PASSWORD = 'ImaniPrima@2026';
const AUCTION_ID = '50000000-0000-4000-8000-000000000071';
const REQUEST_ID = '40000000-0000-4000-8000-000000000071';
const BEST_BID_ID = '60000000-0000-4000-8000-000000000071';
const ORDER_ID = '70000000-0000-4000-8000-000000000071';
const ASSET_ID = '20000000-0000-4000-8000-000000000071';

function apiData<T>(data: T) {
  return { success: true, message: 'OK', data };
}

function pageResult(items: unknown[]) {
  return apiData({
    items,
    meta: { page: 1, limit: 50, total: items.length, totalPages: items.length ? 1 : 0 },
  });
}

async function login(page: Page, email: string, destination: RegExp): Promise<string> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill(email);
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(destination);

  return page.evaluate(() => {
    const storedUser = localStorage.getItem('auction_session_user');
    if (!storedUser) throw new Error('Authenticated session was not found.');
    return JSON.parse(storedUser).id;
  });
}

function roomFixture(buyerId: string) {
  const now = Date.now();
  const buyer = {
    id: buyerId,
    name: 'Buyer Operasional',
    email: 'buyer1@imaniprima.local',
    verificationStatus: 'VERIFIED',
  };
  const request = {
    id: REQUEST_ID,
    buyerId,
    categoryId: 'c0000000-0000-4000-8000-000000000001',
    requestType: 'OTHER',
    title: 'Distribusi dokumen regional',
    description: 'Pengiriman dokumen kontrak antarkantor dengan penanganan prioritas.',
    originLocation: 'Jakarta Selatan',
    destinationLocation: 'Bandung',
    startAt: new Date(now + 48 * 3_600_000).toISOString(),
    endAt: new Date(now + 56 * 3_600_000).toISOString(),
    maxBudget: 500000,
    currency: 'IDR',
    status: 'ON_AUCTION',
    createdAt: new Date(now - 24 * 3_600_000).toISOString(),
    buyer,
    category: {
      id: 'c0000000-0000-4000-8000-000000000001',
      name: 'Layanan Logistik',
      slug: 'layanan-logistik',
      status: 'ACTIVE',
    },
    requestedAttributeValues: [
      {
        id: 'requested-attribute-1',
        serviceRequestId: REQUEST_ID,
        categoryAttributeId: 'category-attribute-1',
        value: 'PRIORITY',
        normalizedText: 'priority',
        categoryAttribute: {
          id: 'category-attribute-1',
          label: 'Tingkat Penanganan',
          isRequired: true,
          isFilterable: true,
          sortOrder: 1,
          attributeType: {
            id: 'attribute-type-1',
            code: 'SERVICE_LEVEL',
            name: 'Tingkat Layanan',
            valueType: 'SELECT',
          },
        },
      },
    ],
  };
  const auction = {
    id: AUCTION_ID,
    creatorId: buyerId,
    serviceRequestId: REQUEST_ID,
    title: 'Lelang distribusi dokumen regional',
    description: 'Bandingkan penawaran seller untuk kebutuhan distribusi ini.',
    auctionType: 'REVERSE',
    status: 'OPEN',
    startAt: new Date(now - 3_600_000).toISOString(),
    endAt: new Date(now + 24 * 3_600_000).toISOString(),
    startingPrice: 500000,
    reservePrice: null,
    bidStepAmount: 10000,
    currency: 'IDR',
    publishedAt: new Date(now - 3_600_000).toISOString(),
    createdAt: new Date(now - 24 * 3_600_000).toISOString(),
    creator: buyer,
    serviceRequest: request,
    order: null,
  };

  return { auction, request };
}

function bidFixtures(vendorId: string) {
  const seller = {
    id: vendorId,
    name: 'PT Kurir Prioritas',
    email: 'vendor1@imaniprima.local',
    verificationStatus: 'VERIFIED',
  };
  const bestBid = {
    id: BEST_BID_ID,
    auctionId: AUCTION_ID,
    bidderId: vendorId,
    assetId: ASSET_ID,
    amount: 420000,
    currency: 'IDR',
    status: 'ACTIVE',
    notes: 'Termasuk penanganan dokumen prioritas.',
    submittedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    bidder: seller,
    asset: {
      id: ASSET_ID,
      ownerId: vendorId,
      categoryId: 'c0000000-0000-4000-8000-000000000001',
      name: 'Kurir Dokumen Prioritas',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Jakarta Selatan',
    },
  };
  const secondBid = {
    ...bestBid,
    id: '60000000-0000-4000-8000-000000000072',
    bidderId: 'seller-alternative',
    amount: 460000,
    bidder: {
      id: 'seller-alternative',
      name: 'Seller Alternatif',
      email: 'seller2@example.test',
      verificationStatus: 'VERIFIED',
    },
  };
  return { bestBid, secondBid };
}

function sellerAsset(vendorId: string) {
  return {
    id: ASSET_ID,
    ownerId: vendorId,
    categoryId: 'c0000000-0000-4000-8000-000000000001',
    name: 'Kurir Dokumen Prioritas',
    assetType: 'OTHER',
    status: 'ACTIVE',
    baseLocation: 'Jakarta Selatan',
    serviceArea: 'Jabodetabek dan Bandung',
    createdAt: new Date().toISOString(),
    attributeValues: [
      {
        id: 'listing-attribute-1',
        assetId: ASSET_ID,
        categoryAttributeId: 'category-attribute-1',
        value: 'PRIORITY',
        normalizedText: 'priority',
      },
    ],
  };
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test('buyer compares offers and selects a seller from the auction room', async ({
  page,
}, testInfo) => {
  const buyerId = await login(page, 'buyer1@imaniprima.local', /\/rentals$/);
  const vendorId = '10000000-0000-4000-8000-000000000003';
  const { auction } = roomFixture(buyerId);
  const { bestBid, secondBid } = bidFixtures(vendorId);

  await page.route(`**/api/v1/auctions/${AUCTION_ID}`, async (route) => {
    if (route.request().method() === 'PATCH') {
      await route.fallback();
      return;
    }
    await route.fulfill({ json: apiData(auction) });
  });
  await page.route('**/api/v1/bids?*', (route) =>
    route.fulfill({ json: pageResult([secondBid, bestBid]) }),
  );
  await page.route(`**/api/v1/auctions/${AUCTION_ID}/select-winner`, (route) =>
    route.fulfill({
      json: apiData({
        ...auction,
        status: 'CLOSED',
        closedAt: new Date().toISOString(),
        order: {
          id: ORDER_ID,
          orderType: 'REVERSE_AUCTION',
          winningBidId: BEST_BID_ID,
          buyerId,
          vendorId,
          amount: bestBid.amount,
          currency: bestBid.currency,
          status: 'PENDING_PAYMENT',
          createdAt: new Date().toISOString(),
        },
      }),
    }),
  );

  await page.goto(`/auctions/${AUCTION_ID}`);

  await expect(
    page.getByRole('heading', { name: 'Distribusi dokumen regional', exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText('Anda sebagai Buyer')).toBeVisible();
  await expect(page.locator('article.bid-card')).toHaveCount(2);
  const preferredSeller = page.locator('article.bid-card').filter({
    hasText: 'PT Kurir Prioritas',
  });
  await expect(preferredSeller).toHaveClass(/best/);
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('buyer-auction-room.png'), fullPage: true });

  await preferredSeller.getByRole('button', { name: 'Pilih seller' }).click();
  await preferredSeller.getByRole('button', { name: 'Ya, pilih' }).click();

  await expect(page.getByText('Seller sudah dipilih')).toBeVisible();
  await expect(page.getByRole('link', { name: /Buka pesanan/ })).toHaveAttribute(
    'href',
    `/orders/${ORDER_ID}`,
  );
});

test('seller submits a matching listing offer from the auction room', async ({
  page,
}, testInfo) => {
  const vendorId = await login(page, 'vendor1@imaniprima.local', /\/assets$/);
  const buyerId = '10000000-0000-4000-8000-000000000001';
  const { auction, request } = roomFixture(buyerId);
  const asset = sellerAsset(vendorId);
  const createdBid = {
    ...bidFixtures(vendorId).bestBid,
    amount: 430000,
    notes: 'Armada dan jadwal sudah disiapkan.',
  };

  await page.route(`**/api/v1/auctions/${AUCTION_ID}`, (route) =>
    route.fulfill({ json: apiData(auction) }),
  );
  await page.route('**/api/v1/bids?*', (route) => route.fulfill({ json: pageResult([]) }));
  await page.route('**/api/v1/assets/me?*', (route) =>
    route.fulfill({ json: pageResult([asset]) }),
  );
  await page.route(`**/api/v1/assets/${ASSET_ID}/availabilities?*`, (route) =>
    route.fulfill({
      json: pageResult([
        {
          id: '30000000-0000-4000-8000-000000000071',
          assetId: ASSET_ID,
          status: 'AVAILABLE',
          startAt: new Date(new Date(request.startAt).getTime() - 3_600_000).toISOString(),
          endAt: new Date(new Date(request.endAt).getTime() + 3_600_000).toISOString(),
          priceAmount: 500000,
          currency: 'IDR',
        },
      ]),
    }),
  );
  await page.route('**/api/v1/bids', async (route) => {
    expect(route.request().method()).toBe('POST');
    const payload = route.request().postDataJSON();
    expect(payload.assetId).toBe(ASSET_ID);
    expect(payload.amount).toBe(430000);
    await route.fulfill({ json: apiData(createdBid) });
  });

  await page.goto(`/auctions/${AUCTION_ID}`);

  await expect(page.getByText('Anda sebagai Seller')).toBeVisible();
  await expect(page.getByText('1 listing dalam kategori ini')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('seller-auction-room.png'), fullPage: true });

  await page.getByRole('button', { name: 'Kirim penawaran' }).click();
  const composer = page.getByRole('dialog', { name: 'Ajukan penawaran' });
  await composer.getByLabel('Harga total penawaran').fill('430000');
  await composer.getByLabel('Catatan penawaran').fill('Armada dan jadwal sudah disiapkan.');
  await composer.getByRole('checkbox', { name: /^Saya memastikan/ }).check();
  await composer.getByRole('button', { name: 'Kirim penawaran' }).click();

  await expect(page.getByText('Penawaran berhasil dikirim kepada buyer.')).toBeVisible();
  await expect(page.locator('article.bid-card')).toHaveCount(1);
  await expect(page.getByText('Armada dan jadwal sudah disiapkan.')).toBeVisible();
});
