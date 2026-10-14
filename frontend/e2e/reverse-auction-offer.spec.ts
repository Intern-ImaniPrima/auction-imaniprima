import { expect, Page, test } from '@playwright/test';
import { fillDateTime } from './helpers/date-time';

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
  startAt: '2026-01-01',
  endAt: '2099-10-01',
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
    else if (path === '/users/me') data = user;
    else if (path === '/health') data = { status: 'ok' };
    else if (path === '/wallet/me') data = { id: 'wallet', balance: 1000000, currency: 'IDR' };
    else if (path === '/auctions/auction') data = auction;
    else if (path === '/bids') data = paged(currentBids);
    else if (path === '/assets/me') data = paged([listing]);
    else if (path.endsWith('/availabilities')) data = paged([]);
    else if (path === '/categories') data = paged([category]);
    else if (['/notifications/me', '/orders/me', '/rentals/me', '/payments/me'].includes(path))
      data = paged([]);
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
  await dialog.getByLabel('Harga total penawaran').fill('450000');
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
