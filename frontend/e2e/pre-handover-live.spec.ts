import { APIResponse, BrowserContext, expect, Page, Response, test } from '@playwright/test';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fillDateTime } from './helpers/date-time';
import type {
  AuthData,
  Auction,
  Bid,
  OrderGroup,
  Payment,
  PaymentReceipt,
  RentalOrder,
  Wallet,
} from '../src/app/core/models';

type Account = { email: string; password: string; id?: string; token?: string };
type Entity = { id: string; status: string; title: string };
const API = 'http://127.0.0.1:4318/api/v1';

async function data<T = Entity>(response: APIResponse | Response): Promise<T> {
  expect(
    response.ok(),
    `HTTP ${response.status()} ${new URL(response.url()).pathname}`,
  ).toBeTruthy();
  return (await response.json()).data;
}
const headers = (account: Account) => ({ Authorization: `Bearer ${account.token}` });
const instant = (value: number) => new Date(value).toISOString();

test('real three-role booking, reverse quote, deposit return and access boundaries', async ({
  browser,
  request,
  baseURL,
}, info) => {
  expect(baseURL).toBe('http://127.0.0.1:4318');
  const manifest = JSON.parse(
    readFileSync(
      resolve('../backend/test-results/pre-mentor-2026-11-09/browser.private.json'),
      'utf8',
    ),
  );
  const admin: Account = manifest.accounts.admin;
  const tag = randomUUID().slice(0, 8);
  const contexts: BrowserContext[] = [];
  const errors: string[] = [];
  async function api<T = Entity>(
    method: 'get' | 'post' | 'patch',
    path: string,
    actor?: Account,
    payload?: unknown,
  ) {
    return data<T>(
      await request[method](API + path, {
        headers: {
          ...(actor ? headers(actor) : {}),
          ...(method === 'post' && ['/wallet/top-ups', '/payments'].includes(path)
            ? { 'Idempotency-Key': randomUUID() }
            : {}),
        },
        ...(payload ? { data: payload } : {}),
      }),
    );
  }
  async function authenticate(account: Account) {
    const login = await api<AuthData>('post', '/auth/login', undefined, account);
    account.token = login.tokens.accessToken;
    account.id = login.user.id;
  }
  async function account(role: 'BUYER' | 'VENDOR', name: string): Promise<Account> {
    const credentials = {
      email: `${role.toLowerCase()}-${randomUUID()}@example.test`,
      password: 'Qa9!' + randomBytes(12).toString('hex'),
    };
    await api('post', '/auth/register', undefined, { ...credentials, name, role });
    const delivery = await api<{ devPreview?: { token: string } }>(
      'post',
      '/auth/email-verification/request',
      undefined,
      {
        email: credentials.email,
      },
    );
    expect(delivery.devPreview?.token).toBeTruthy();
    await api('post', '/auth/email-verification/confirm', undefined, {
      token: delivery.devPreview!.token,
    });
    const created: Account = credentials;
    await authenticate(created);
    return created;
  }
  async function pageFor(account: Account) {
    const context = await browser.newContext({ ...info.project.use, baseURL });
    contexts.push(context);
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/auth');
    await page.getByLabel('Email', { exact: true }).fill(account.email);
    await page.getByLabel('Password', { exact: true }).fill(account.password);
    await page.getByRole('button', { name: 'Masuk', exact: true }).click();
    await expect(page).not.toHaveURL(/\/auth$/);
    return page;
  }
  async function capture(page: Page, name: string) {
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('app-spinner')).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath(name + '.png'), fullPage: true });
  }
  async function payment(actor: Account, targetType: string, targetId: string, amount: number) {
    await data(
      await request.post(API + '/wallet/top-ups', {
        headers: { ...headers(actor), 'Idempotency-Key': randomUUID() },
        data: { amount, currency: 'IDR' },
      }),
    );
    return data(
      await request.post(API + '/payments', {
        headers: { ...headers(actor), 'Idempotency-Key': randomUUID() },
        data: { targetType, targetId },
      }),
    );
  }
  async function checkout(page: Page, route: string, targetId: string, expected: number) {
    await page.goto(route);
    await page.getByRole('button', { name: 'Bayar sekarang', exact: true }).click();
    const result = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/payments') && response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Konfirmasi dan bayar', exact: true }).click();
    const paid = await data<Payment>(await result);
    expect(paid.amount).toBe(expected);
    expect(paid.rentalOrderId || paid.orderId).toBe(targetId);
    await capture(page, 'paid-' + targetId.slice(0, 8));
  }
  try {
    await authenticate(admin);
    await api('patch', '/marketplace-config', admin, {
      listingApprovalRequired: true,
      sellerKybRequired: false,
      buyerKycRequired: false,
      buyerKycThresholdAmount: null,
      paymentSimulationMode: 'WALLET',
    });
    const buyer = await account('BUYER', 'Pengadaan Nusantara ' + tag);
    const seller = await account('VENDOR', 'Armada Mandiri ' + tag);
    const outsider = await account('VENDOR', 'Seller Lain ' + tag);
    const category = await api('post', '/categories', admin, {
      name: 'Sewa Armada QA ' + tag,
      slug: 'pre-mentor-' + tag,
      durationUnit: 'hour',
    });
    const listing = await api('post', '/assets', seller, {
      name: 'Truk Box CDD untuk Distribusi ' + tag,
      categoryId: category.id,
      description:
        'Armada box untuk distribusi terjadwal. Tarif per unit per jam; deposit kembali penuh saat layanan selesai. Data sintetis khusus QA.',
      assetType: 'OTHER',
      baseLocation: 'Jakarta Utara',
      totalQuantity: 2,
      defaultPriceAmount: 100000,
      depositAmount: 50000,
      locationMode: 'MOVING',
      trackingMode: 'NONE',
      metadata: { imageUrl: '/images/marketplace/truck-box-canter.jpg' },
    });
    expect((await api('patch', `/assets/${listing.id}/submit`, seller)).status).toBe(
      'PENDING_APPROVAL',
    );
    const adminPage = await pageFor(admin);
    await adminPage.goto('/admin/listings');
    await capture(adminPage, '01-admin-review-queue');
    await api('patch', `/assets/${listing.id}/review`, admin, {
      decision: 'APPROVE',
      reviewNote: 'Pemeriksaan sintetis pra-handover; bukan penawaran komersial.',
    });
    const supply = await api('post', `/assets/${listing.id}/availabilities`, seller, {
      startAt: instant(Date.now() - 86400000),
      endAt: instant(Date.now() + 20 * 86400000),
      status: 'AVAILABLE',
      priceAmount: 100000,
    });
    // A short, genuine future booking matures while the remaining UI journey runs.
    const shortEnd = Date.now() + 45000;
    const short = await api('post', '/rentals', buyer, {
      availabilityId: supply.id,
      quantity: 1,
      startAt: instant(Date.now() + 5000),
      endAt: instant(shortEnd),
    });
    await payment(buyer, 'RENTAL_ORDER', short.id, 150000);
    await api('patch', `/rentals/${short.id}/acknowledge`, seller, {
      note: 'Armada siap sesuai jadwal.',
    });
    const buyerPage = await pageFor(buyer);
    const sellerPage = await pageFor(seller);
    await sellerPage.goto('/assets');
    await capture(sellerPage, '02-seller-approved-listing');
    await api('post', '/wallet/top-ups', buyer, { amount: 3000000, currency: 'IDR' });
    await buyerPage.goto('/rentals/' + listing.id);
    const date = new Date(Date.now() + 2 * 86400000);
    const day = new Date(+date + 7 * 3600000).toISOString().slice(0, 10);
    await buyerPage.locator(`app-availability-calendar button[data-date="${day}"]`).click();
    const chips = buyerPage.getByRole('group', { name: 'Pilih jam sewa' });
    await chips.getByRole('button', { name: /^09.00 sampai 10.00/ }).click();
    await chips.getByRole('button', { name: /^11.00 sampai 12.00/ }).click();
    await buyerPage.getByLabel('Jumlah unit', { exact: true }).fill('2');
    await buyerPage.getByLabel('Jumlah unit', { exact: true }).blur();
    await capture(buyerPage, '03-buyer-three-hour-two-unit-quote');
    const bookingResponse = buyerPage.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/rentals') && response.request().method() === 'POST',
    );
    await buyerPage.locator('form button.submit-button').click();
    const rental = await data<RentalOrder>(await bookingResponse);
    expect(rental).toMatchObject({
      priceAmount: 600000,
      billableUnits: 3,
      quantity: 2,
      depositAmount: 100000,
    });
    await checkout(buyerPage, '/checkout/rentals/' + rental.id, rental.id, 700000);
    await sellerPage.goto('/orders/rentals/' + rental.id);
    await sellerPage.getByRole('button', { name: 'Konfirmasi kesiapan', exact: true }).click();
    await expect(sellerPage.getByText('Kesiapan dikonfirmasi', { exact: true })).toBeVisible();
    await capture(sellerPage, '04-seller-readiness');
    const forbidden = await request.get(`${API}/rentals/${rental.id}`, {
      headers: headers(outsider),
    });
    expect(forbidden.status()).toBe(403);
    await buyerPage.goto(`/orders/rentals/${rental.id}/receipt`);
    await expect(
      buyerPage.getByRole('heading', { name: 'Bukti Transaksi', exact: true }),
    ).toBeVisible();
    await expect(buyerPage.getByText('Deposit simulasi', { exact: true })).toBeVisible();
    await expect(buyerPage.locator('.payment-summary')).toContainText('Total dibayar');
    await capture(buyerPage, '05-direct-receipt');

    const startAt = instant(Date.now() + 5 * 86400000),
      endAt = instant(Date.now() + 5 * 86400000 + 3 * 3600000);
    const requirement = await api('post', '/service-requests', buyer, {
      categoryId: category.id,
      requestType: 'OTHER',
      title: 'Distribusi tiga jam ' + tag,
      description:
        'Satu truk box untuk distribusi selama tiga jam. Penawaran adalah total paket, bukan tarif satu jam.',
      startAt,
      endAt,
      maxBudget: 600000,
      quantity: 1,
      status: 'OPEN',
      originLocation: 'Jakarta Utara',
    });
    const auction = await api('post', '/auctions', buyer, {
      serviceRequestId: requirement.id,
      title: requirement.title,
      auctionType: 'REVERSE',
      startAt: instant(Date.now() - 1000),
      endAt: instant(Date.now() + 3600000),
      startingPrice: 600000,
    });
    await api('patch', `/auctions/${auction.id}/publish`, buyer);
    await sellerPage.goto('/auctions/' + auction.id);
    await sellerPage.getByRole('button', { name: 'Kirim penawaran', exact: true }).click();
    const dialog = sellerPage.getByRole('dialog');
    await dialog.getByLabel('Produk yang ditawarkan', { exact: true }).selectOption(listing.id);
    await dialog.getByLabel('Total harga penawaran', { exact: true }).fill('250000');
    await dialog.locator('input[formcontrolname="confirmed"]').check();
    const bidResponse = sellerPage.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/bids') && response.request().method() === 'POST',
    );
    await dialog.getByRole('button', { name: 'Kirim penawaran', exact: true }).click();
    expect((await data<Bid>(await bidResponse)).amount).toBe(250000);
    await capture(sellerPage, '06-reverse-offer');
    await buyerPage.goto('/auctions/' + auction.id);
    await buyerPage.getByRole('button', { name: 'Pilih seller', exact: true }).click();
    const awardResponse = buyerPage.waitForResponse(
      (response) =>
        response.url().endsWith('/select-winner') && response.request().method() === 'PATCH',
    );
    await buyerPage.getByRole('button', { name: 'Ya, pilih', exact: true }).click();
    const award = await data<Auction>(await awardResponse);
    const order = award.order!;
    expect(order.amount).toBe(250000);
    await checkout(buyerPage, '/orders/' + order.id, order.id, 300000);
    await buyerPage.goto('/orders/' + order.id + '/receipt');
    await expect(
      buyerPage.getByRole('heading', { name: 'Bukti Transaksi', exact: true }),
    ).toBeVisible();
    await expect(buyerPage.getByText('Penawaran sewa', { exact: true })).toBeVisible();
    await expect(buyerPage.getByText('Deposit simulasi', { exact: true })).toBeVisible();
    await expect(buyerPage.locator('.payment-summary')).toContainText('Total dibayar');
    await capture(buyerPage, '07-reverse-receipt-three-hours-fixed-quote');

    const amendmentBalance = (await api<Wallet>('get', '/wallet/me', buyer)).balance;
    await buyerPage.goto('/orders/rentals/' + rental.id);
    await sellerPage.goto('/orders/rentals/' + rental.id);
    const buyerChange = buyerPage.locator('app-rental-change-panel');
    const sellerChange = sellerPage.locator('app-rental-change-panel');
    await buyerChange.getByRole('button', { name: 'Ajukan jadwal lain' }).click();
    const extendedEnd = new Date(Date.parse(rental.bookingEndAt!) + 3600000);
    const extendedWib = new Date(+extendedEnd + 7 * 3600000).toISOString().slice(0, 16);
    await fillDateTime(buyerChange, 'Selesai baru', extendedWib);
    await buyerChange.getByRole('button', { name: 'Kirim pengajuan' }).click();
    await expect(sellerChange.getByRole('button', { name: 'Terima jadwal baru' })).toBeVisible({
      timeout: 15000,
    });
    await sellerChange.getByRole('button', { name: 'Terima jadwal baru' }).click();
    await expect(buyerChange.getByText('Diterima', { exact: true })).toBeVisible({
      timeout: 15000,
    });
    const amended = await api('get', `/rentals/${rental.id}`, buyer);
    expect(amended).toMatchObject({
      priceAmount: 800000,
      depositAmount: 100000,
      bookingEndAt: extendedEnd.toISOString(),
    });
    expect((await api<Wallet>('get', '/wallet/me', buyer)).balance).toBe(amendmentBalance - 200000);
    const originalReceipt = await api<PaymentReceipt>(
      'get',
      `/payments/receipts/RENTAL_ORDER/${rental.id}`,
      buyer,
    );
    expect(originalReceipt.payment.amount).toBe(700000);
    await capture(buyerPage, '08-paid-amendment-both-parties-accepted');

    const otherAsset = await api('post', '/assets', outsider, {
      name: 'Armada Box Mitra ' + tag,
      categoryId: category.id,
      assetType: 'OTHER',
      baseLocation: 'Jakarta Utara',
      purpose: 'INVENTORY',
      totalQuantity: 2,
      defaultPriceAmount: 150000,
    });
    const multiStart = instant(Date.now() + 7 * 86400000);
    const multiEnd = instant(Date.now() + 7 * 86400000 + 3 * 3600000);
    const multiRequest = await api('post', '/service-requests', buyer, {
      categoryId: category.id,
      requestType: 'OTHER',
      title: 'Distribusi gabungan tiga armada ' + tag,
      startAt: multiStart,
      endAt: multiEnd,
      quantity: 3,
      fulfillmentMode: 'MULTI_SELLER',
      maxBudget: 1000000,
      status: 'OPEN',
      originLocation: 'Jakarta Utara',
    });
    const multi = await api('post', '/auctions', buyer, {
      serviceRequestId: multiRequest.id,
      title: multiRequest.title,
      auctionType: 'REVERSE',
      startAt: instant(Date.now() - 1000),
      endAt: instant(Date.now() + 3600000),
      startingPrice: 1000000,
    });
    await api('patch', `/auctions/${multi.id}/publish`, buyer);
    await api('post', '/bids', seller, {
      auctionId: multi.id,
      assetId: listing.id,
      quantity: 2,
      priceBasis: 'PER_UNIT',
      unitOfferAmount: 150000,
    });
    await api('post', '/bids', outsider, {
      auctionId: multi.id,
      assetId: otherAsset.id,
      quantity: 2,
      priceBasis: 'PER_UNIT',
      unitOfferAmount: 175000,
    });
    await buyerPage.goto('/auctions/' + multi.id);
    const ownBid = buyerPage.locator('.bid-card').filter({ hasText: 'Armada Mandiri ' + tag });
    const otherBid = buyerPage.locator('.bid-card').filter({ hasText: 'Seller Lain ' + tag });
    await ownBid.getByRole('checkbox', { name: 'Masukkan ke alokasi' }).check();
    await otherBid.getByRole('checkbox', { name: 'Masukkan ke alokasi' }).check();
    const otherQuantity = otherBid.getByRole('spinbutton');
    await otherQuantity.fill('1');
    await otherQuantity.blur();
    const allocate = buyerPage.getByRole('button', {
      name: 'Konfirmasi pilihan Seller',
      exact: true,
    });
    await expect(allocate).toBeEnabled();
    await capture(buyerPage, '09-multi-seller-allocation-preview');
    const allocationResponse = buyerPage.waitForResponse(
      (response) =>
        response.url().endsWith('/allocations') && response.request().method() === 'POST',
    );
    await allocate.click();
    const group = await data<OrderGroup>(await allocationResponse);
    expect(group).toMatchObject({ totalAmount: 475000, status: 'PENDING_PAYMENT' });
    expect(group.orders).toHaveLength(2);
    await expect(buyerPage).toHaveURL(new RegExp('/orders/groups/' + group.id));
    const groupBalance = (await api<Wallet>('get', '/wallet/me', buyer)).balance;
    const groupPayment = buyerPage.waitForResponse(
      (response) =>
        response.url().endsWith(`/order-groups/${group.id}/payments`) &&
        response.request().method() === 'POST',
    );
    await buyerPage.getByRole('button', { name: 'Bayar seluruh alokasi', exact: true }).click();
    await data(await groupPayment);
    const paidGroup = await api<OrderGroup>('get', `/order-groups/${group.id}`, buyer);
    expect(paidGroup.status).toBe('CONFIRMED');
    expect(paidGroup.orders.every((item) => item.status === 'CONFIRMED')).toBe(true);
    expect((await api<Wallet>('get', '/wallet/me', buyer)).balance).toBe(groupBalance - 575000);
    expect(
      (
        await request.get(API + '/order-groups/' + group.id, { headers: headers(outsider) })
      ).status(),
    ).toBe(403);
    await capture(buyerPage, '10-multi-seller-paid-once');

    const balanceBefore = (await api<Wallet>('get', '/wallet/me', buyer)).balance;
    await expect.poll(() => Date.now(), { timeout: 60000 }).toBeGreaterThan(shortEnd);
    await sellerPage.goto('/orders/rentals/' + short.id);
    await sellerPage.getByRole('button', { name: 'Tandai layanan selesai', exact: true }).click();
    await sellerPage
      .getByRole('alertdialog')
      .locator('textarea')
      .fill('Layanan QA telah dipenuhi sesuai jadwal.');
    await sellerPage
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Ya, selesai', exact: true })
      .click();
    await expect(
      sellerPage.getByRole('heading', { name: 'Pemenuhan selesai', exact: true }),
    ).toBeVisible();
    await expect
      .poll(async () => (await api<Wallet>('get', '/wallet/me', buyer)).balance)
      .toBe(balanceBefore + 50000);
    await capture(sellerPage, '11-seller-completed-deposit-returned');
    await expect(sellerPage.locator('.ref-code').first()).toHaveText(
      '#' + short.id.slice(-8).toUpperCase(),
    );
    await expect(
      sellerPage.getByText(
        new RegExp('Sewa langsung #' + short.id.slice(-8).toUpperCase() + ' sudah'),
      ),
    ).toBeVisible();
    expect((await api('get', `/rentals/${short.id}`, buyer)).status).toBe('COMPLETED');
    expect(errors).toEqual([]);
  } finally {
    for (const context of contexts) await context.close();
  }
});
