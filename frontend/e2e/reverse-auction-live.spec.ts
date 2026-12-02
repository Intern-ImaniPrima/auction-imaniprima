import { APIResponse, expect, Page, test, TestInfo } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type {
  Asset,
  Auction,
  AuthData,
  Availability,
  Bid,
  Order,
  OrderTimelineEvent,
  PageResult,
  Payment,
  PaymentReceipt,
  ServiceRequest,
  Wallet,
} from '../src/app/core/models';
import { environment } from '../src/environments/environment.e2e';
import { ensureWalletBalance, findFreeWindow } from './support/live-fixtures';
import { fillDateTime } from './helpers/date-time';

const API = process.env['E2E_API_BASE_URL'] || environment.apiBaseUrl;
const PASSWORD = 'ImaniPrima@2026';
const LOGISTICS_CATEGORY_ID = 'c0000000-0000-4000-8000-000000000003';
const VENDOR_1_ASSET_ID = '20000000-0000-4000-8000-000000000001';
const VENDOR_2_ASSET_ID = '20000000-0000-4000-8000-000000000003';
const ATTRIBUTES = {
  loadCapacity: 'd0000000-0000-4000-8000-000000000007',
  serviceArea: 'd0000000-0000-4000-8000-000000000008',
  serviceType: 'd0000000-0000-4000-8000-000000000009',
  vehicleType: 'd0000000-0000-4000-8000-000000000014',
  tracking: 'd0000000-0000-4000-8000-000000000015',
} as const;

async function data<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), `${response.status()} ${response.url()}`).toBeTruthy();
  return (await response.json()).data as T;
}

function authHeaders(session: AuthData): Record<string, string> {
  return { Authorization: `Bearer ${session.tokens.accessToken}` };
}

async function apiLogin(page: Page, account: string): Promise<AuthData> {
  return data<AuthData>(
    await page.request.post(`${API}/auth/login`, {
      data: { email: `${account}@imaniprima.local`, password: PASSWORD },
    }),
  );
}

async function loginViaUi(
  page: Page,
  account: 'buyer1' | 'vendor1' | 'vendor2',
): Promise<AuthData> {
  const origin = new URL(
    process.env['UAT_BASE_URL'] || (API === environment.apiBaseUrl ? 'http://localhost:4300' : API),
  ).origin;
  const cookies = await page.context().cookies();
  if (
    cookies.some((cookie) =>
      ['auction_refresh_session', '__Host-auction_refresh'].includes(cookie.name),
    )
  ) {
    const logout = await page.request.post(`${API}/auth/logout`, {
      headers: { Origin: origin, 'X-Session-Transport': 'cookie' },
      data: {},
    });
    expect(logout.ok()).toBeTruthy();
  }
  await page.goto('/auth');

  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill(`${account}@imaniprima.local`);
  await form.getByLabel('Password').fill(PASSWORD);
  const loginResponse = page.waitForResponse(
    (candidate) =>
      candidate.url() === `${API}/auth/login` && candidate.request().method() === 'POST',
  );
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  const session = await data<AuthData>(await loginResponse);
  await expect(page).toHaveURL(account === 'buyer1' ? /\/rentals$/ : /\/assets$/);
  return session;
}

async function navigateViaUi(page: Page, path: string): Promise<void> {
  const link = page.locator(`a[href="${path}"]:visible`).first();
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL((url) => url.pathname === path);
}

function localDateTime(value: Date): string {
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}T${pad(value.getHours())}:${pad(value.getMinutes())}`;
}

async function capture(page: Page, info: TestInfo, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
  await page.screenshot({ path: info.outputPath(`${name}-viewport.png`), fullPage: false });
}

async function prepareCompatibleListing(
  page: Page,
  adminHeaders: Record<string, string>,
  assetId: string,
  capacity: number,
): Promise<Asset> {
  return data<Asset>(
    await page.request.patch(`${API}/assets/${assetId}`, {
      headers: adminHeaders,
      data: {
        attributeValues: [
          { categoryAttributeId: ATTRIBUTES.serviceType, value: 'CARGO_TRANSPORT' },
          { categoryAttributeId: ATTRIBUTES.loadCapacity, value: capacity },
          { categoryAttributeId: ATTRIBUTES.serviceArea, value: 'DKI Jakarta' },
          { categoryAttributeId: ATTRIBUTES.vehicleType, value: 'Priority cargo van' },
          { categoryAttributeId: ATTRIBUTES.tracking, value: true },
        ],
      },
    }),
  );
}

async function createAvailability(
  page: Page,
  sellerHeaders: Record<string, string>,
  assetId: string,
  startAt: Date,
  endAt: Date,
  projectName: string,
): Promise<Availability> {
  return data<Availability>(
    await page.request.post(`${API}/assets/${assetId}/availabilities`, {
      headers: sellerHeaders,
      data: {
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        priceAmount: 500000,
        currency: 'IDR',
        notes: `Live reverse-auction ${projectName}`,
      },
    }),
  );
}

async function submitBidViaUi(
  page: Page,
  account: 'vendor1' | 'vendor2',
  title: string,
  assetId: string,
  amount: number,
): Promise<Bid> {
  await loginViaUi(page, account);
  await navigateViaUi(page, '/seller/requests');
  await page.getByRole('searchbox', { name: 'Cari permintaan buyer' }).fill(title);

  const opportunity = page.locator('article.opportunity-card').filter({ hasText: title });
  await expect(opportunity).toBeVisible();
  await opportunity.getByRole('link', { name: 'Tinjau kebutuhan' }).click();
  await page.getByRole('button', { name: 'Ajukan penawaran' }).click();

  const composer = page.getByRole('dialog', { name: 'Ajukan penawaran' });
  await composer.getByLabel('Produk yang ditawarkan').selectOption(assetId);
  await composer.getByLabel('Total harga penawaran').fill(String(amount));
  await composer
    .getByLabel('Catatan penawaran')
    .fill(`Armada ${account} siap menjalankan jadwal yang diminta.`);

  const bidResponse = page.waitForResponse(
    (candidate) => candidate.url() === `${API}/bids` && candidate.request().method() === 'POST',
  );
  await composer.getByRole('checkbox', { name: /^Saya memastikan/ }).check();
  await composer.getByRole('button', { name: 'Kirim penawaran' }).click();
  const bid = await data<Bid>(await bidResponse);
  await expect(page.getByText('Penawaran berhasil dikirim kepada buyer.')).toBeVisible();
  return bid;
}

// This scenario intentionally has no page.route interception. Business actions reach Express/PostgreSQL.
test('buyer and two sellers complete a real reverse auction with wallet payment', async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);

  const isMobile = testInfo.project.name.includes('mobile');
  const title = `Distribusi dokumen live ${isMobile ? 'mobile' : 'desktop'} ${randomUUID().slice(0, 8)}`;
  const [adminSession, vendor1Session, vendor2Session] = await Promise.all([
    apiLogin(page, 'admin1'),
    apiLogin(page, 'vendor1'),
    apiLogin(page, 'vendor2'),
  ]);
  const adminHeaders = authHeaders(adminSession);
  const vendor1Headers = authHeaders(vendor1Session);
  const vendor2Headers = authHeaders(vendor2Session);
  const availabilityStart = await findFreeWindow(
    page.request,
    API,
    [
      { assetId: VENDOR_1_ASSET_ID, headers: vendor1Headers },
      { assetId: VENDOR_2_ASSET_ID, headers: vendor2Headers },
    ],
    new Date(Date.now() + (isMobile ? 360 : 240) * 3_600_000),
    12 * 3_600_000,
  );
  const serviceStart = new Date(availabilityStart.getTime() + 2 * 3_600_000);
  const serviceEnd = new Date(serviceStart.getTime() + 8 * 3_600_000);
  const availabilityEnd = new Date(serviceEnd.getTime() + 2 * 3_600_000);

  const [vendor1Asset, vendor2Asset] = await Promise.all([
    prepareCompatibleListing(page, adminHeaders, VENDOR_1_ASSET_ID, 40),
    prepareCompatibleListing(page, adminHeaders, VENDOR_2_ASSET_ID, 25),
  ]);
  expect(vendor1Asset.status).toBe('ACTIVE');
  expect(vendor2Asset.status).toBe('ACTIVE');

  const [vendor1Availability, vendor2Availability] = await Promise.all([
    createAvailability(
      page,
      vendor1Headers,
      VENDOR_1_ASSET_ID,
      availabilityStart,
      availabilityEnd,
      testInfo.project.name,
    ),
    createAvailability(
      page,
      vendor2Headers,
      VENDOR_2_ASSET_ID,
      availabilityStart,
      availabilityEnd,
      testInfo.project.name,
    ),
  ]);
  expect(vendor1Availability.status).toBe('AVAILABLE');
  expect(vendor2Availability.status).toBe('AVAILABLE');

  const buyerSession = await loginViaUi(page, 'buyer1');
  let buyerHeaders = authHeaders(buyerSession);
  const walletBefore = await ensureWalletBalance(page.request, API, buyerHeaders, 450000);

  await navigateViaUi(page, '/buyer/requests');
  await page.locator('.heading-action button.primary-action').click();
  await expect(page).toHaveURL(/\/buyer\/requests\/new$/);
  const editor = page.locator('form.request-editor');
  await editor.getByLabel('Jenis layanan').selectOption(LOGISTICS_CATEGORY_ID);
  await editor.getByLabel('Tipe Layanan *', { exact: true }).selectOption('CARGO_TRANSPORT');
  await editor.getByLabel('Kapasitas Muatan').fill('20');
  await editor.getByLabel('Area Layanan').fill('DKI Jakarta');
  await editor.getByLabel('Jenis Kendaraan').fill('Priority cargo van');
  await editor.getByLabel('Pelacakan Tersedia').check();
  await editor.getByLabel('Judul kebutuhan').fill(title);
  await editor
    .getByLabel('Ruang lingkup')
    .fill(
      'Distribusi dokumen perusahaan dengan pelacakan dan jadwal layanan yang telah ditentukan.',
    );
  await page.getByRole('button', { name: 'Lanjut ke lokasi & jadwal' }).click();
  await editor.getByRole('button', { name: 'Provinsi', exact: true }).click();
  const addressDialog = page.locator('dialog[open]');
  await addressDialog.getByRole('button', { name: 'DKI Jakarta', exact: true }).click();
  await addressDialog
    .getByRole('button', { name: 'Kota Administrasi Jakarta Pusat', exact: true })
    .click();
  await addressDialog.getByRole('button', { name: 'Gambir', exact: true }).click();
  await addressDialog.getByRole('button', { name: 'Gambir', exact: true }).click();
  await editor.getByLabel('Alamat lengkap').fill('Jalan Medan Merdeka 12, titik layanan UAT');
  await editor.getByRole('checkbox', { name: 'Layanan memerlukan lokasi tujuan berbeda' }).check();
  const destination = editor.getByRole('group', { name: 'Lokasi tujuan', exact: true });
  await destination.getByRole('button', { name: 'Provinsi', exact: true }).click();
  const destinationDialog = destination.locator('dialog[open]');
  await destinationDialog.getByRole('button', { name: 'DKI Jakarta', exact: true }).click();
  await destinationDialog
    .getByRole('button', { name: 'Kota Administrasi Jakarta Pusat', exact: true })
    .click();
  await destinationDialog.getByRole('button', { name: 'Gambir', exact: true }).click();
  await destinationDialog.getByRole('button', { name: 'Gambir', exact: true }).click();
  await destination.getByLabel('Alamat lengkap').fill('Jalan Medan Merdeka 27, lokasi tujuan UAT');
  await fillDateTime(editor, 'Mulai layanan', localDateTime(serviceStart));
  await fillDateTime(editor, 'Selesai layanan', localDateTime(serviceEnd));
  await editor.getByLabel('Anggaran maksimum').fill('500000');
  await page.getByRole('button', { name: 'Periksa draf' }).click();
  await capture(page, testInfo, 'reverse-request-review');

  const requestResponse = page.waitForResponse(
    (candidate) =>
      candidate.url() === `${API}/service-requests` && candidate.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Simpan draf' }).click();
  const serviceRequest = await data<ServiceRequest>(await requestResponse);
  await expect(page).toHaveURL(new RegExp(`/buyer/requests/${serviceRequest.id}$`));
  expect(serviceRequest.status).toBe('DRAFT');

  const openResponse = page.waitForResponse(
    (candidate) =>
      candidate.url() === `${API}/service-requests/${serviceRequest.id}/open` &&
      candidate.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Buka kebutuhan' }).click();
  expect((await data<ServiceRequest>(await openResponse)).status).toBe('OPEN');

  await page.locator('.detail-heading').getByRole('button', { name: 'Atur lelang balik' }).click();
  const auctionDialog = page.getByRole('dialog', { name: 'Atur lelang balik' });
  const auctionResponse = page.waitForResponse(
    (candidate) => candidate.url() === `${API}/auctions` && candidate.request().method() === 'POST',
  );
  await auctionDialog.getByRole('button', { name: 'Simpan lelang' }).click();
  const auction = await data<Auction>(await auctionResponse);
  expect(auction.status).toBe('DRAFT');

  const publishResponse = page.waitForResponse(
    (candidate) =>
      candidate.url() === `${API}/auctions/${auction.id}/publish` &&
      candidate.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Terbitkan lelang' }).click();
  expect((await data<Auction>(await publishResponse)).status).toBe('OPEN');
  await capture(page, testInfo, 'reverse-auction-published');

  const vendor1Bid = await submitBidViaUi(page, 'vendor1', title, VENDOR_1_ASSET_ID, 480000);
  await capture(page, testInfo, 'reverse-vendor-1-bid');
  const vendor2Bid = await submitBidViaUi(page, 'vendor2', title, VENDOR_2_ASSET_ID, 450000);
  await capture(page, testInfo, 'reverse-vendor-2-bid');
  expect(vendor1Bid.status).toBe('ACTIVE');
  expect(vendor2Bid.status).toBe('ACTIVE');

  buyerHeaders = authHeaders(await loginViaUi(page, 'buyer1'));
  await navigateViaUi(page, '/buyer/requests');
  await navigateViaUi(page, `/buyer/requests/${serviceRequest.id}`);
  await expect(page.getByRole('heading', { name: 'Pilih penawaran terbaik' })).toBeVisible();
  const winningOffer = page.locator('article.bid-row').filter({ hasText: 'Vendor Demo 2' });
  await expect(winningOffer.getByText('Rp450.000')).toBeVisible();
  await capture(page, testInfo, 'reverse-bid-comparison');

  await winningOffer.getByRole('button', { name: 'Pilih seller' }).click();
  const winnerDialog = page.getByRole('dialog', { name: 'Pilih Vendor Demo 2?' });
  const winnerResponse = page.waitForResponse(
    (candidate) =>
      candidate.url() === `${API}/auctions/${auction.id}/select-winner` &&
      candidate.request().method() === 'PATCH',
  );
  await winnerDialog.getByRole('button', { name: 'Ya, pilih seller' }).click();
  const closedAuction = await data<Auction>(await winnerResponse);
  const orderId = closedAuction.order?.id;
  expect(closedAuction.status).toBe('CLOSED');
  expect(orderId).toBeTruthy();
  await expect(page.getByText('Seller berhasil dipilih')).toBeVisible();

  await page.getByRole('link', { name: 'Buka pesanan' }).last().click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderId}$`));
  await expect(page.getByRole('heading', { name: 'Selesaikan pembayaran pesanan' })).toBeVisible();
  await expect(page.getByText('Saldo mencukupi')).toBeVisible();

  const paymentResponse = page.waitForResponse(
    (candidate) => candidate.url() === `${API}/payments` && candidate.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Bayar sekarang' }).click();
  const paymentReview = page.getByRole('dialog', { name: 'Konfirmasi pembayaran' });
  await expect(paymentReview).toBeVisible();
  await expect(paymentReview).toContainText('450.000');
  await paymentReview.getByRole('button', { name: 'Konfirmasi dan bayar', exact: true }).click();
  const paymentHttpResponse = await paymentResponse;
  const payment = await data<Payment>(paymentHttpResponse);
  expect(paymentHttpResponse.request().headers()['idempotency-key']).toBeTruthy();
  expect(payment.status).toBe('SUCCEEDED');
  expect(payment.orderId).toBe(orderId);
  await expect(page.getByRole('heading', { name: 'Pesanan sudah dikonfirmasi' })).toBeVisible();
  await expect(page.getByText('Pembayaran tercatat dan pesanan aktif')).toBeVisible();
  await capture(page, testInfo, 'reverse-order-confirmed');

  await loginViaUi(page, 'vendor2');
  if (isMobile) await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(`/orders/${orderId}`);
  await page.getByLabel('Catatan kesiapan').fill('Armada dan petugas siap sesuai penawaran.');
  await capture(page, testInfo, 'reverse-seller-readiness-form');
  const readinessResponse = page.waitForResponse(
    (candidate) =>
      candidate.url() === `${API}/orders/${orderId}/acknowledge` &&
      candidate.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Konfirmasi kesiapan', exact: true }).click();
  const acknowledged = await data<Order>(await readinessResponse);
  expect(acknowledged.status).toBe('CONFIRMED');
  expect(acknowledged.sellerAcknowledgedAt).toBeTruthy();
  expect(acknowledged.amount).toBe(450000);
  await expect(page.getByLabel('Catatan kesiapan')).toHaveCount(0);
  await capture(page, testInfo, 'reverse-seller-ready');
  buyerHeaders = authHeaders(await loginViaUi(page, 'buyer1'));
  await page.goto(`/orders/${orderId}`);
  await expect(page.locator('.readiness-status')).toContainText(
    'Armada dan petugas siap sesuai penawaran.',
  );
  await expect(page.getByRole('button', { name: 'Konfirmasi kesiapan', exact: true })).toHaveCount(
    0,
  );
  await capture(page, testInfo, 'reverse-buyer-sees-readiness');

  const reservedSlotQuery = new URLSearchParams({
    limit: '100',
    status: 'RESERVED',
    startFrom: serviceStart.toISOString(),
    startTo: serviceStart.toISOString(),
  });
  const [savedRequest, savedAuction, savedBids, savedOrder, walletAfter, receipt, timeline, slots] =
    await Promise.all([
      data<ServiceRequest>(
        await page.request.get(`${API}/service-requests/${serviceRequest.id}`, {
          headers: buyerHeaders,
        }),
      ),
      data<Auction>(
        await page.request.get(`${API}/auctions/${auction.id}`, { headers: buyerHeaders }),
      ),
      data<PageResult<Bid>>(
        await page.request.get(`${API}/bids?auctionId=${auction.id}&limit=20`, {
          headers: buyerHeaders,
        }),
      ),
      data<Order>(await page.request.get(`${API}/orders/${orderId}`, { headers: buyerHeaders })),
      data<Wallet>(await page.request.get(`${API}/wallet/me`, { headers: buyerHeaders })),
      data<PaymentReceipt>(
        await page.request.get(`${API}/payments/receipts/AUCTION_ORDER/${orderId}`, {
          headers: buyerHeaders,
        }),
      ),
      data<OrderTimelineEvent[]>(
        await page.request.get(`${API}/orders/${orderId}/timeline`, { headers: buyerHeaders }),
      ),
      data<PageResult<Availability>>(
        await page.request.get(
          `${API}/assets/${VENDOR_2_ASSET_ID}/availabilities?${reservedSlotQuery.toString()}`,
          { headers: vendor2Headers },
        ),
      ),
    ]);

  expect(savedRequest.status).toBe('CLOSED');
  expect(savedAuction.status).toBe('CLOSED');
  expect(savedAuction.order?.id).toBe(orderId);
  expect(savedBids.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: vendor1Bid.id, status: 'REJECTED' }),
      expect.objectContaining({ id: vendor2Bid.id, status: 'WINNING' }),
    ]),
  );
  expect(savedOrder.status).toBe('CONFIRMED');
  expect(savedOrder.vendorId).toBe(vendor2Session.user.id);
  expect(savedOrder.assetId).toBe(VENDOR_2_ASSET_ID);
  expect(savedOrder.amount).toBe(450000);
  expect(savedOrder.sellerAcknowledgedAt).toBe(acknowledged.sellerAcknowledgedAt);
  expect(
    timeline.filter((event) => event.metadata?.['reason'] === 'SELLER_ACKNOWLEDGED'),
  ).toHaveLength(1);
  expect(walletAfter.balance).toBe(walletBefore.balance - 450000);
  expect(receipt.payment.id).toBe(payment.id);
  expect(receipt.payment.status).toBe('SUCCEEDED');
  expect(timeline.map((event) => event.eventType)).toEqual(
    expect.arrayContaining(['CREATED', 'PAYMENT_SUCCEEDED']),
  );
  expect(slots.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        assetId: VENDOR_2_ASSET_ID,
        status: 'RESERVED',
        startAt: savedRequest.startAt,
        endAt: savedRequest.endAt,
      }),
    ]),
  );
});
