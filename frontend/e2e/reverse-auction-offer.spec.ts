import { expect, Page, test } from '@playwright/test';
import { fillDateTime } from './helpers/date-time';
import { emptyCatalog } from './helpers/catalog-fixture';

const category = { id: 'category', name: 'Venue Rental', durationUnit: 'hour', status: 'ACTIVE' };
const attribute = { id: 'capacity', label: 'Kapasitas', attributeType: { valueType: 'NUMBER' } };
const listing = {
  id: 'listing',
  categoryId: category.id,
  category,
  ownerId: 'seller',
  name: 'Ruang Rapat Melati',
  assetType: 'OTHER',
  status: 'ACTIVE',
  baseLocation: 'Jakarta',
  attributeValues: [{ categoryAttributeId: attribute.id, value: 5, normalizedNumber: 5 }],
  createdAt: '2026-01-01',
};
const request = {
  id: 'request',
  buyerId: 'buyer',
  categoryId: category.id,
  category,
  requestType: 'OTHER',
  title: 'Ruang Rapat 50 Peserta',
  description: 'Pertemuan tim perusahaan untuk evaluasi tahunan.',
  originLocation: 'Jakarta Pusat',
  startAt: '2099-10-20T02:00:00Z',
  endAt: '2099-10-20T10:00:00Z',
  maxBudget: 500000,
  currency: 'IDR',
  status: 'ON_AUCTION',
  requestedAttributeValues: [
    {
      id: 'required',
      categoryAttributeId: attribute.id,
      categoryAttribute: attribute,
      value: 50,
      normalizedNumber: 50,
    },
  ],
};
const auction = {
  id: 'auction',
  serviceRequestId: request.id,
  serviceRequest: request,
  creatorId: 'buyer',
  title: 'Lelang balik ruang rapat',
  auctionType: 'REVERSE',
  status: 'OPEN',
  startAt: '2026-01-01T00:00:00Z',
  endAt: '2099-10-01T00:00:00Z',
  startingPrice: 500000,
  currency: 'IDR',
  createdAt: '2026-01-01',
};
const offerSnapshot = {
  version: 1,
  listingName: listing.name,
  attributes: [
    {
      categoryAttributeId: attribute.id,
      label: attribute.label,
      requested: 50,
      offered: 5,
      needsReview: true,
    },
  ],
};
const bids = [400000, 450000].map((amount, index) => ({
  id: `bid-${index}`,
  auctionId: auction.id,
  bidderId: index ? 'seller-2' : 'seller',
  assetId: listing.id,
  asset: listing,
  bidder: { name: index ? 'Seller Dua' : 'Seller Satu', verificationStatus: 'VERIFIED' },
  amount,
  currency: 'IDR',
  status: 'ACTIVE',
  submittedAt: '2026-10-14T08:00Z',
  notes: 'Ruang alternatif untuk lima peserta, bukan kapasitas 50 orang.',
  offeredStartAt: index ? '2099-10-21T02:15:00Z' : request.startAt,
  offeredEndAt: index ? '2099-10-21T10:30:00Z' : request.endAt,
  offerSnapshot,
}));
const paged = (items: unknown[]) => ({
  items,
  meta: { page: 1, limit: 100, total: items.length, totalPages: 1 },
});

for (const scenario of [
  { unit: 'hour', rate: 800000, endAt: '2099-10-20T05:00:00Z', expected: 2400000 },
  { unit: 'day', rate: 2000000, endAt: '2099-10-23T02:00:00Z', expected: 6000000 },
]) {
  test(`reverse ${scenario.unit} reference calculates the whole interval only on explicit action`, async ({
    page,
  }, info) => {
    const errors = await setup(page, 'VENDOR');
    const pricingCategory = { ...category, durationUnit: scenario.unit };
    await page.route('**/api/v1/auctions/auction', (route) =>
      route.fulfill({
        json: {
          success: true,
          data: {
            ...auction,
            startingPrice: 9000000,
            serviceRequest: {
              ...request,
              category: pricingCategory,
              endAt: scenario.endAt,
              maxBudget: 9000000,
            },
          },
        },
      }),
    );
    await page.route('**/api/v1/assets/me?*', (route) =>
      route.fulfill({
        json: {
          success: true,
          data: paged([
            {
              ...listing,
              category: pricingCategory,
              metadata: {
                rentalPricing: { unitPriceAmount: scenario.rate, currency: 'IDR' },
              },
            },
          ]),
        },
      }),
    );
    await page.goto('/seller/requests/auction/bid');
    const dialog = page.getByRole('dialog', { name: 'Ajukan penawaran' });
    const amount = dialog.getByLabel('Total harga penawaran');
    await amount.fill('123456');
    await expect(dialog.getByRole('region', { name: 'Referensi harga aset' })).toContainText(
      new Intl.NumberFormat('id-ID').format(scenario.expected),
    );
    await expect(amount).toHaveValue('123.456');
    await dialog.getByRole('button', { name: 'Gunakan perhitungan ini' }).click();
    await expect(amount).toHaveValue(new Intl.NumberFormat('id-ID').format(scenario.expected));
    await page.screenshot({
      path: info.outputPath(`reverse-${scenario.unit}-total.png`),
      fullPage: false,
    });
    expect(errors).toEqual([]);
  });
}

test('seller explicitly calculates a total for the offered duration without automatic repricing', async ({
  page,
}, info) => {
  const errors = await setup(page, 'VENDOR');
  await page.route('**/api/v1/assets/me?*', async (route) =>
    route.fulfill({
      json: {
        success: true,
        data: paged([
          { ...listing, metadata: { rentalPricing: { unitPriceAmount: 50000, currency: 'IDR' } } },
        ]),
      },
    }),
  );
  await page.goto('/seller/requests/auction/bid');
  const dialog = page.getByRole('dialog', { name: 'Ajukan penawaran' });
  await expect(dialog.getByRole('region', { name: 'Referensi harga aset' })).toContainText(
    '400.000',
  );
  const amount = dialog.getByLabel('Total harga penawaran');
  await amount.fill('123456');
  await dialog.getByRole('button', { name: 'Gunakan perhitungan ini' }).click();
  await expect(amount).toHaveValue('400.000');
  await dialog.getByLabel('Tawarkan waktu alternatif').check();
  await fillDateTime(dialog, 'Mulai layanan', '2099-10-21T09:00');
  await fillDateTime(dialog, 'Selesai layanan', '2099-10-21T12:00');
  await expect(dialog.getByRole('region', { name: 'Referensi harga aset' })).toContainText(
    '150.000',
  );
  await expect(amount).toHaveValue('400.000');
  await dialog.getByRole('button', { name: 'Gunakan perhitungan ini' }).click();
  await expect(amount).toHaveValue('150.000');
  await dialog.locator('.offer-price-reference').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('06-explicit-price-calculation.png') });
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(errors).toEqual([]);
});

for (const role of ['VENDOR', 'BUYER'] as const) {
  test(`${role} order workspace separates the three-hour service from one fixed-price package`, async ({
    page,
  }, info) => {
    const errors = await setup(page, role);
    const order = {
      id: 'order-price',
      orderType: 'REVERSE_AUCTION',
      auctionId: auction.id,
      buyerId: 'buyer',
      vendorId: 'seller',
      amount: 800000,
      currency: 'IDR',
      status: role === 'VENDOR' ? 'CONFIRMED' : 'PENDING_PAYMENT',
      trackingMode: 'NONE',
      createdAt: '2026-10-19T08:00:00Z',
      paymentExpiresAt: '2099-10-01T00:00:00Z',
      bookingStartAt: '2099-10-20T02:00:00Z',
      bookingEndAt: '2099-10-20T05:00:00Z',
      serviceRequest: request,
      auction,
      timeline: [],
      fulfillmentEvidence: [],
      buyer: { id: 'buyer', name: 'Buyer QA' },
      vendor: { id: 'seller', name: 'Seller QA' },
    };
    await page.route('**/api/v1/orders/order-price', async (route) =>
      route.fulfill({ json: { success: true, data: order } }),
    );
    await page.goto('/orders/order-price');
    await expect(page.locator('.order-summary')).toContainText('3 jam layanan');
    await expect(page.locator('.order-summary')).toContainText(
      'Untuk 1 unit selama seluruh jadwal yang disepakati',
    );
    const panel = page.locator('.payment-panel');
    await expect(panel).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    if (role === 'VENDOR') {
      await expect(
        panel.getByRole('button', { name: 'Konfirmasi kesiapan', exact: true }),
      ).toBeEnabled();
      await expect(panel.getByRole('button', { name: 'Tandai layanan selesai' })).toBeDisabled();
      await expect(panel.locator('.seller-status h2')).toHaveCSS('color', 'rgb(20, 36, 33)');
    } else {
      await panel.getByRole('button', { name: 'Bayar sekarang' }).click();
      const review = page.getByRole('dialog', { name: 'Konfirmasi pembayaran' });
      await expect(review).toContainText('3 jam');
      await expect(review).toContainText('1 paket penawaran untuk seluruh jadwal');
      await expect(review).toContainText('800.000');
      await review.getByRole('button', { name: 'Batal', exact: true }).click();
    }
    await page.screenshot({
      path: info.outputPath(`07-${role.toLowerCase()}-order-workspace.png`),
      fullPage: true,
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(errors).toEqual([]);
  });
}

async function setup(
  page: Page,
  role: 'BUYER' | 'VENDOR',
  currentBids = role === 'BUYER' ? bids : [],
) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const user = {
    id: role === 'BUYER' ? 'buyer' : 'seller',
    name: 'UX Reverse',
    email: 'ux-reverse@example.test',
    roles: [role],
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
  };
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    let data: unknown;
    if (path === '/auth/session')
      data = { user, tokens: { accessToken: 'nonsecret-reverse-fixture', tokenType: 'Bearer' } };
    else if (path === '/chat/unread-count') data = { unread: 0 };
    else if (path === '/users/me') data = user;
    else if (path === '/health') data = { status: 'ok' };
    else if (path === '/wallet/me')
      data = {
        id: 'wallet',
        userId: user.id,
        balance: 1000000,
        currency: 'IDR',
        createdAt: '2026-10-19T00:00:00Z',
        updatedAt: '2026-10-19T00:00:00Z',
      };
    else if (path === '/auctions/auction') data = auction;
    else if (path === '/bids') data = paged(currentBids);
    else if (path === '/assets/me') data = paged([listing]);
    else if (path.endsWith('/availabilities')) data = paged([]);
    else if (path === '/categories' || path === '/public/categories') data = paged([category]);
    else if (path === '/rentals/catalog' || path === '/public/catalog') data = emptyCatalog();
    else if (path === '/meta/maps/config') data = { provider: 'NONE', addressSearchEnabled: false };
    else if (path === '/orders/order-price/change-requests')
      data = { order: { id: 'order-price' }, items: [] };
    else if (['/notifications/me', '/orders/me', '/rentals/me', '/payments/me'].includes(path))
      data = paged([]);
    else if (path === '/meta/booking-policy')
      data = {
        userId: user.id,
        verificationStatus: 'VERIFIED',
        sellerKybRequired: false,
        buyerKycRequired: false,
        buyerKycThresholdAmount: null,
        listingApprovalRequired: false,
        defaultCurrency: 'IDR',
      };
    else if (path === '/meta/upload-policy')
      data = {
        verification: { maxSizeBytes: 5 * 1024 * 1024 },
        evidence: { maxSizeBytes: 10 * 1024 * 1024, maxFiles: 5 },
        listing: { maxSizeBytes: 5 * 1024 * 1024, maxFiles: 8 },
      };
    else throw new Error(`Unexpected reverse fixture request: ${path}`);
    await route.fulfill({ json: { success: true, data } });
  });
  await page.routeWebSocket(/\/socket\.io\//, (socket) => {
    socket.onMessage((message) => {
      if (typeof message === 'string' && message.startsWith('40'))
        socket.send('40{"sid":"reverse-ux"}');
    });
    socket.send(
      '0{"sid":"reverse-ux-engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}',
    );
  });
  return errors;
}

test('seller can bid despite different catalogue specs and no public availability', async ({
  page,
}, info) => {
  const errors = await setup(page, 'VENDOR');
  let posted: Record<string, unknown> | undefined;
  await page.route('**/api/v1/bids', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    posted = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { success: true, data: { ...bids[0], ...posted } } });
  });
  await page.goto('/auctions/auction');
  await page.getByRole('button', { name: 'Spesifikasi', exact: true }).click();
  await expect(page.locator('.specification-list')).toContainText('50');
  await page.getByRole('button', { name: 'Kirim penawaran', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Ajukan penawaran' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Ada perbedaan');
  await expect(dialog).toContainText('Jadwal belum tercantum');
  await dialog.getByLabel('Total harga penawaran').fill('450000');
  await dialog
    .getByLabel('Catatan penawaran')
    .fill('Ruang alternatif untuk lima peserta, bukan kapasitas 50 orang.');
  await dialog.getByLabel('Tawarkan waktu alternatif').check();
  await fillDateTime(dialog, 'Mulai layanan', '2099-10-21T09:15');
  await fillDateTime(dialog, 'Selesai layanan', '2099-10-21T17:30');
  await dialog.getByRole('checkbox', { name: /^Saya memastikan/ }).check();
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('seller-offer-form.png'), fullPage: false });
  await dialog.getByRole('button', { name: 'Kirim penawaran', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('status')).toContainText('Penawaran berhasil');
  expect(posted).toMatchObject({
    assetId: listing.id,
    amount: 450000,
    offeredStartAt: '2099-10-21T02:15:00.000Z',
    offeredEndAt: '2099-10-21T10:30:00.000Z',
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('buyer compares differences and deliberately selects a higher-priced alternative', async ({
  page,
}, info) => {
  const errors = await setup(page, 'BUYER');
  let selected: Record<string, unknown> | undefined;
  await page.route('**/api/v1/auctions/auction/select-winner', async (route) => {
    selected = route.request().postDataJSON();
    await route.fulfill({
      json: {
        success: true,
        data: {
          ...auction,
          status: 'CLOSED',
          order: {
            id: 'order-fixture',
            amount: 450000,
            currency: 'IDR',
            status: 'PENDING_PAYMENT',
          },
        },
      },
    });
  });
  await page.goto('/auctions/auction');
  const cards = page.locator('.bid-card');
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText(/400[.,]000/);
  await cards.last().getByRole('button', { name: 'Pilih seller', exact: true }).click();
  await expect(cards.last()).toContainText('Penawaran berbeda dari kebutuhan awal');
  await expect(cards.last().locator('details')).toHaveAttribute('open', '');
  await page.screenshot({ path: info.outputPath('buyer-review-offer.png'), fullPage: true });
  await cards.last().getByRole('button', { name: 'Ya, pilih', exact: true }).click();
  expect(selected).toEqual({ bidId: 'bid-1' });
  await expect(page.getByRole('link', { name: /Buka pesanan/ })).toHaveAttribute(
    'href',
    '/orders/order-fixture',
  );
  await expect(page.locator('.next-step')).toContainText('Lanjutkan pembayaran');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('existing seller bid route opens the same composer and supports keyboard cancellation', async ({
  page,
}) => {
  await setup(page, 'VENDOR');
  await page.goto('/seller/requests/auction/bid');
  await expect(page.getByRole('dialog', { name: 'Ajukan penawaran' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();
});

test('seller creates internal inventory through the existing creator and returns to the untouched draft', async ({
  page,
}, info) => {
  const errors = await setup(page, 'VENDOR');
  const created = {
    ...listing,
    id: 'internal-resource',
    name: 'Ruang Internal QA',
    status: 'INVENTORY',
  };
  let saved: Record<string, unknown> | undefined;
  let posted: Record<string, unknown> | undefined;
  await page.route('**/api/v1/assets/me?*', async (route) =>
    route.fulfill({ json: { success: true, data: paged(saved ? [created, listing] : [listing]) } }),
  );
  await page.route('**/api/v1/assets', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    saved = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { success: true, data: created } });
  });
  await page.route('**/api/v1/meta/regions/**', async (route) => {
    const level = new URL(route.request().url()).pathname.split('/').at(-1)!;
    const names: Record<string, string> = {
      provinces: 'DKI Jakarta',
      regencies: 'Jakarta Pusat',
      districts: 'Menteng',
      villages: 'Gondangdia',
    };
    await route.fulfill({ json: { data: [{ code: level, name: names[level] }] } });
  });
  await page.route('**/api/v1/bids', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    posted = route.request().postDataJSON();
    await route.fulfill({
      status: 201,
      json: { success: true, data: { ...bids[0], ...posted, asset: created } },
    });
  });
  await page.goto('/seller/requests/auction/bid');
  let dialog = page.getByRole('dialog', { name: 'Ajukan penawaran' });
  await dialog.getByLabel('Total harga penawaran').fill('425000');
  await dialog.getByLabel('Catatan penawaran').fill('Catatan tetap utuh setelah membuat aset.');
  await dialog.getByLabel('Tawarkan waktu alternatif').check();
  await fillDateTime(dialog, 'Mulai layanan', '2099-10-21T09:17');
  await fillDateTime(dialog, 'Selesai layanan', '2099-10-21T17:30');
  await dialog.getByRole('button', { name: 'Buat produk baru' }).click();
  let creator = page.getByRole('dialog', { name: 'Buat produk baru' });
  await expect(creator).toBeVisible();
  await creator.getByRole('button', { name: 'Batal', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Ajukan penawaran' });
  await expect(dialog.getByLabel('Total harga penawaran')).toHaveValue('425.000');
  await expect(dialog.getByLabel('Catatan penawaran')).toHaveValue(
    'Catatan tetap utuh setelah membuat aset.',
  );
  await dialog.getByRole('button', { name: 'Buat produk baru' }).click();
  creator = page.getByRole('dialog', { name: 'Buat produk baru' });
  await creator.getByRole('button', { name: /^Lanjut$/ }).click();
  await creator.getByLabel('Nama aset', { exact: true }).fill(created.name);
  await creator.getByRole('button', { name: 'Provinsi', exact: true }).click();
  for (const name of ['DKI Jakarta', 'Jakarta Pusat', 'Menteng', 'Gondangdia']) {
    await page
      .getByRole('dialog', { name: /^Pilih/ })
      .getByRole('button', { name, exact: true })
      .click();
  }
  await creator.getByLabel('Alamat lengkap').fill('Jalan Pengujian QA Nomor 19');
  await creator.getByRole('button', { name: /^Lanjut$/ }).click();
  await creator.getByRole('button', { name: /^Lanjut$/ }).click();
  await expect(creator).toContainText('Aset disimpan secara internal');
  expect(await creator.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('01-internal-asset-review.png'), fullPage: false });
  await creator.getByRole('button', { name: 'Simpan aset', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Ajukan penawaran' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Produk yang ditawarkan')).toHaveValue(created.id);
  await expect(dialog.getByLabel('Total harga penawaran')).toHaveValue('425.000');
  await expect(dialog.getByRole('checkbox', { name: /^Saya memastikan/ })).not.toBeChecked();
  expect(posted).toBeUndefined();
  expect(saved).toMatchObject({
    purpose: 'INVENTORY',
    categoryId: category.id,
    name: created.name,
  });
  await page.screenshot({ path: info.outputPath('02-restored-offer.png'), fullPage: false });
  await dialog.getByRole('checkbox', { name: /^Saya memastikan/ }).check();
  await dialog.getByRole('button', { name: 'Kirim penawaran', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  expect(posted).toMatchObject({
    assetId: created.id,
    amount: 425000,
    offeredStartAt: '2099-10-21T02:17:00.000Z',
    offeredEndAt: '2099-10-21T10:30:00.000Z',
  });
  expect(errors).toEqual([]);
});

test('date boundary disables invalid clock options and conflicts block only the effective offer interval', async ({
  page,
}, info) => {
  await setup(page, 'VENDOR');
  await page.route('**/api/v1/assets/listing/availabilities?*', async (route) =>
    route.fulfill({
      json: {
        success: true,
        data: paged([
          {
            id: 'blocked',
            assetId: listing.id,
            status: 'BLOCKED',
            startAt: request.startAt,
            endAt: request.endAt,
          },
        ]),
      },
    }),
  );
  await page.goto('/seller/requests/auction/bid');
  const dialog = page.getByRole('dialog', { name: 'Ajukan penawaran' });
  await expect(dialog.getByRole('alert')).toContainText('diblokir');
  await expect(dialog.getByRole('button', { name: 'Kirim penawaran', exact: true })).toBeDisabled();
  await dialog.getByLabel('Tawarkan waktu alternatif').check();
  await fillDateTime(dialog, 'Mulai layanan', '2099-10-21T09:17');
  await dialog.getByLabel('Selesai layanan', { exact: true }).fill('2099-10-21');
  await expect(
    dialog.getByLabel('Jam Selesai layanan').locator('option[value="08"]'),
  ).toHaveJSProperty('disabled', true);
  await dialog.getByLabel('Jam Selesai layanan').selectOption('09');
  await expect(
    dialog.getByLabel('Menit Selesai layanan').locator('option[value="17"]'),
  ).toHaveJSProperty('disabled', true);
  await fillDateTime(dialog, 'Selesai layanan', '2099-10-21T17:30');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog).toContainText('21 Okt 2099, 09.17');
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('03-effective-schedule.png'), fullPage: false });
});

async function buyerWorkspace(page: Page, open = false) {
  await setup(page, 'BUYER');
  const current = { ...request, status: open ? 'OPEN' : 'DRAFT' };
  const workspace = {
    ...paged(open ? [current] : []),
    facets: {
      all: open ? 1 : 0,
      active: open ? 1 : 0,
      drafts: 0,
      bidding: 0,
      selected: 0,
      completed: 0,
    },
  };
  await page.route('**/api/v1/service-requests/me/workspace?*', async (route) =>
    route.fulfill({ json: { success: true, data: workspace } }),
  );
  await page.route('**/api/v1/auctions/me?*', async (route) =>
    route.fulfill({ json: { success: true, data: paged([]) } }),
  );
  await page.route('**/api/v1/service-requests/request', async (route) =>
    route.fulfill({ json: { success: true, data: current } }),
  );
  return current;
}

test('returning from asset registration cannot submit a draft after the auction closes', async ({
  page,
}) => {
  await setup(page, 'VENDOR');
  let closed = false;
  let submissions = 0;
  await page.route('**/api/v1/auctions/auction', async (route) =>
    route.fulfill({
      json: { success: true, data: { ...auction, status: closed ? 'CLOSED' : 'OPEN' } },
    }),
  );
  await page.route('**/api/v1/bids', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    submissions++;
    await route.fulfill({ status: 409, json: { success: false, message: 'Auction closed' } });
  });
  await page.goto('/seller/requests/auction/bid');
  await page
    .getByRole('dialog', { name: 'Ajukan penawaran' })
    .getByRole('button', { name: 'Buat produk baru' })
    .click();
  closed = true;
  await page
    .getByRole('dialog', { name: 'Buat produk baru' })
    .getByRole('button', { name: 'Batal', exact: true })
    .click();
  await expect(page.getByRole('alert')).toContainText('tidak sedang menerima penawaran');
  await expect(page.getByRole('dialog', { name: 'Ajukan penawaran' })).not.toBeVisible();
  expect(submissions).toBe(0);
});

test('Buyer service dates remain WIB when preparing and submitting a new request', async ({
  page,
}, info) => {
  await buyerWorkspace(page);
  let posted: Record<string, unknown> | undefined;
  await page.route('**/api/v1/meta/regions/**', async (route) => {
    const level = new URL(route.request().url()).pathname.split('/').at(-1)!;
    const names: Record<string, string> = {
      provinces: 'DKI Jakarta',
      regencies: 'Jakarta Pusat',
      districts: 'Menteng',
      villages: 'Gondangdia',
    };
    await route.fulfill({ json: { data: [{ code: level, name: names[level] }] } });
  });
  await page.route('**/api/v1/service-requests', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    posted = route.request().postDataJSON();
    await route.fulfill({
      status: 201,
      json: { success: true, data: { ...request, ...posted, id: 'request' } },
    });
  });
  await page.goto('/buyer/requests/new');
  const editor = page.locator('form.request-editor');
  await editor.getByLabel('Jenis layanan').selectOption(category.id);
  await editor.getByLabel('Judul kebutuhan').fill('Rapat QA zona waktu WIB');
  await editor.getByLabel('Ruang lingkup').fill('Rapat internal untuk pengujian waktu layanan.');
  await editor.getByRole('button', { name: 'Lanjut ke lokasi & jadwal' }).click();
  await editor.getByRole('button', { name: 'Provinsi', exact: true }).click();
  for (const name of ['DKI Jakarta', 'Jakarta Pusat', 'Menteng', 'Gondangdia']) {
    await page
      .getByRole('dialog', { name: /^Pilih/ })
      .getByRole('button', { name, exact: true })
      .click();
  }
  await editor.getByLabel('Alamat lengkap').fill('Jalan QA Nomor 19');
  await fillDateTime(editor, 'Mulai layanan', '2099-10-20T09:17');
  await fillDateTime(editor, 'Selesai layanan', '2099-10-20T17:30');
  await editor.getByLabel('Anggaran maksimum').fill('500000');
  await editor.getByRole('button', { name: 'Periksa draf' }).click();
  await expect(editor).toContainText('20 Okt 2099, 09.17');
  await expect(editor).toContainText('20 Okt 2099, 17.30');
  await page.screenshot({ path: info.outputPath('04-buyer-wib-review.png'), fullPage: true });
  await editor.getByRole('button', { name: 'Simpan draf', exact: true }).click();
  await expect.poll(() => posted).toBeTruthy();
  expect(posted).toMatchObject({
    startAt: '2099-10-20T02:17:00.000Z',
    endAt: '2099-10-20T10:30:00.000Z',
  });
});

test('Buyer auction deadline is distinct from usage dates and cannot exceed service start', async ({
  page,
}, info) => {
  await buyerWorkspace(page, true);
  await page.goto('/buyer/requests/request');
  await page.getByRole('button', { name: 'Atur lelang balik', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Atur lelang balik' });
  const end = dialog.getByLabel('Tutup penawaran', { exact: true });
  await expect(end).toHaveAttribute('max', '2099-10-20');
  await end.fill('2099-10-20');
  await expect(
    dialog.getByLabel('Jam Tutup penawaran').locator('option[value="10"]'),
  ).toHaveJSProperty('disabled', true);
  await dialog.getByLabel('Jam Tutup penawaran').selectOption('09');
  await expect(
    dialog.getByLabel('Menit Tutup penawaran').locator('option[value="01"]'),
  ).toHaveJSProperty('disabled', true);
  await expect(dialog).toContainText('WIB');
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('05-buyer-bidding-period.png'), fullPage: false });
});
