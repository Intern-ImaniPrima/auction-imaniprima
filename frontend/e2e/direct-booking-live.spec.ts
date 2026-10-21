import { APIResponse, expect, Page, test, TestInfo } from '@playwright/test';
import type {
  AuthData,
  Availability,
  OrderTimelineEvent,
  PageResult,
  Payment,
  PaymentReceipt,
  RentalOrder,
  Wallet,
} from '../src/app/core/models';
import { environment } from '../src/environments/environment.e2e';
import { ensureWalletBalance, findFreeWindow } from './support/live-fixtures';
import { fillDateTime } from './helpers/date-time';

const API = process.env['E2E_API_BASE_URL'] || environment.apiBaseUrl;
const PASSWORD = 'ImaniPrima@2026';
const LISTING_ID = '20000000-0000-4000-8000-000000000003';
const LISTING_NAME = 'Priority Cargo Van Service';
const PRICE_PER_DAY = 600000;

async function data<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), `${response.status()} ${response.url()}`).toBeTruthy();
  return (await response.json()).data as T;
}

async function apiLogin(page: Page, account: string): Promise<AuthData> {
  return data<AuthData>(
    await page.request.post(`${API}/auth/login`, {
      data: {
        email: `${account}@imaniprima.local`,
        password: PASSWORD,
      },
    }),
  );
}

async function loginBuyer(page: Page, account: 'buyer1' | 'buyer2'): Promise<AuthData> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill(`${account}@imaniprima.local`);
  await form.getByLabel('Password').fill(PASSWORD);
  const response = page.waitForResponse(
    (candidate) =>
      candidate.url() === `${API}/auth/login` && candidate.request().method() === 'POST',
  );
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  const session = (await (await response).json()).data as AuthData;
  await expect(page).toHaveURL(/\/rentals$/);
  return session;
}

function authHeaders(session: AuthData): Record<string, string> {
  return { Authorization: `Bearer ${session.tokens.accessToken}` };
}

function roundUpToHalfHour(value: Date): Date {
  const result = new Date(value);
  result.setSeconds(0, 0);
  const minutes = result.getMinutes();
  result.setMinutes(minutes === 0 || minutes === 30 ? minutes : minutes < 30 ? 30 : 60);
  return result;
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
}

// This scenario intentionally has no page.route interception. Every write and read reaches Express/PostgreSQL.
test('buyer completes a real direct booking and wallet payment', async ({ page }, testInfo) => {
  test.setTimeout(90_000);

  const isMobile = testInfo.project.name.includes('mobile');
  const buyerAccount = isMobile ? 'buyer2' : 'buyer1';
  const conflictBuyerAccount = isMobile ? 'buyer1' : 'buyer2';
  const sellerSession = await apiLogin(page, 'vendor2');
  const sellerHeaders = authHeaders(sellerSession);
  const slotStart = await findFreeWindow(
    page.request,
    API,
    [{ assetId: LISTING_ID, headers: sellerHeaders }],
    roundUpToHalfHour(new Date(Date.now() + (isMobile ? 110 : 32) * 60 * 60 * 1000)),
    30 * 60 * 60 * 1000,
  );
  const slotEnd = new Date(slotStart.getTime() + 30 * 60 * 60 * 1000);
  const availability = await data<Availability>(
    await page.request.post(`${API}/assets/${LISTING_ID}/availabilities`, {
      headers: sellerHeaders,
      data: {
        startAt: slotStart.toISOString(),
        endAt: slotEnd.toISOString(),
        priceAmount: PRICE_PER_DAY,
        currency: 'IDR',
        notes: `Live direct-booking ${testInfo.project.name}`,
      },
    }),
  );
  expect(availability.status).toBe('AVAILABLE');

  const buyerSession = await loginBuyer(page, buyerAccount);
  const buyerHeaders = authHeaders(buyerSession);
  const walletBefore = await ensureWalletBalance(page.request, API, buyerHeaders, PRICE_PER_DAY);

  const listing = page.locator('article.listing-card').filter({ hasText: LISTING_NAME });
  await expect(listing).toBeVisible();
  await listing.getByRole('link', { name: 'Lihat detail' }).click();
  await expect(page.getByRole('heading', { name: LISTING_NAME, exact: true })).toBeVisible();

  const slotList = page.locator('.slot-list');
  await expect(slotList).toHaveCSS('overflow-y', 'auto');
  expect(await slotList.evaluate((node) => node.clientHeight)).toBeLessThanOrEqual(352);
  const lastSlot = slotList.locator('input').last();
  await lastSlot.focus();
  await expect(lastSlot).toBeFocused();
  const focusedSlotIsVisible = await lastSlot.evaluate((node) => {
    const option = node.closest('label')!.getBoundingClientRect();
    const list = node.closest('.slot-list')!.getBoundingClientRect();
    return option.bottom > list.top && option.top < list.bottom;
  });
  expect(focusedSlotIsVisible).toBe(true);

  const slotOption = page.locator(`input[type="radio"][value="${availability.id}"]`);
  await expect(slotOption).toBeVisible();
  await slotOption.check();
  const selectedStart = slotStart;
  const selectedEnd = new Date(selectedStart.getTime() + 20 * 60 * 60 * 1000);
  await fillDateTime(page.locator('main'), 'Mulai sewa', localDateTime(selectedStart));
  await fillDateTime(page.locator('main'), 'Selesai sewa', localDateTime(selectedEnd));
  const selectedMonth = new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  }).format(selectedStart);
  await expect(page.locator('app-availability-calendar header > strong')).toHaveText(selectedMonth);
  await page
    .getByLabel('Catatan untuk seller')
    .fill('Dokumen prioritas harus ditangani sesuai jadwal perusahaan.');
  await expect(page.locator('.selected-summary')).toContainText('Rp600.000 per hari');
  await capture(page, testInfo, 'direct-booking-detail');

  const rentalResponse = page.waitForResponse(
    (candidate) => candidate.url() === `${API}/rentals` && candidate.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Lanjutkan pemesanan' }).click();
  const rental = (await (await rentalResponse).json()).data as RentalOrder;
  expect(rental.status).toBe('PENDING_PAYMENT');
  expect(rental.availabilityId).toBe(availability.id);
  expect(rental.priceAmount).toBe(PRICE_PER_DAY);
  expect(rental.billableUnits).toBe(1);
  expect(
    new Date(rental.bookingEndAt!).getTime() - new Date(rental.bookingStartAt!).getTime(),
  ).toBe(20 * 60 * 60 * 1000);

  await expect(page).toHaveURL(new RegExp(`/checkout/rentals/${rental.id}$`));
  await expect(page.getByRole('heading', { name: 'Pesanan sewa langsung' })).toBeVisible();
  await expect(page.getByText('Saldo mencukupi')).toBeVisible();
  await capture(page, testInfo, 'direct-booking-checkout');

  await page.getByRole('button', { name: 'Bayar sekarang' }).click();
  await expect(page.getByRole('heading', { name: 'Konfirmasi pembayaran' })).toBeVisible();
  const paymentResponse = page.waitForResponse(
    (candidate) => candidate.url() === `${API}/payments` && candidate.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Konfirmasi dan bayar' }).click();
  const paymentHttpResponse = await paymentResponse;
  const payment = (await paymentHttpResponse.json()).data as Payment;
  expect(paymentHttpResponse.request().headers()['idempotency-key']).toBeTruthy();
  expect(payment.status).toBe('SUCCEEDED');
  expect(payment.simulationMode).toBe('WALLET');
  expect(payment.rentalOrderId).toBe(rental.id);
  expect(payment.amount).toBe(PRICE_PER_DAY);

  await expect(
    page.getByRole('heading', { name: 'Pesanan sewa berhasil, jadwal sudah dikunci.' }),
  ).toBeVisible();
  await capture(page, testInfo, 'direct-booking-paid');
  await page.getByRole('button', { name: 'Buka pesanan' }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/rentals/${rental.id}\\?payment=success$`));
  await expect(page.locator('.order-status')).toHaveText('Dikonfirmasi');
  await expect(
    page.getByText('Pembayaran berhasil. Booking Anda sudah dikonfirmasi.'),
  ).toBeVisible();

  const supplyQuery = new URLSearchParams({
    limit: '100',
    startFrom: slotStart.toISOString(),
    startTo: slotEnd.toISOString(),
  });
  const [savedRental, walletAfter, receipt, timeline, sellerSlots] = await Promise.all([
    data<RentalOrder>(
      await page.request.get(`${API}/rentals/${rental.id}`, { headers: buyerHeaders }),
    ),
    data<Wallet>(await page.request.get(`${API}/wallet/me`, { headers: buyerHeaders })),
    data<PaymentReceipt>(
      await page.request.get(`${API}/payments/receipts/RENTAL_ORDER/${rental.id}`, {
        headers: buyerHeaders,
      }),
    ),
    data<OrderTimelineEvent[]>(
      await page.request.get(`${API}/rentals/${rental.id}/timeline`, { headers: buyerHeaders }),
    ),
    data<PageResult<Availability>>(
      await page.request.get(`${API}/assets/${LISTING_ID}/availabilities?${supplyQuery}`, {
        headers: sellerHeaders,
      }),
    ),
  ]);

  expect(savedRental.status).toBe('CONFIRMED');
  expect(savedRental.confirmedAt).toBeTruthy();
  expect(walletAfter.balance).toBe(walletBefore.balance - PRICE_PER_DAY);
  expect(receipt.payment.id).toBe(payment.id);
  expect(receipt.payment.status).toBe('SUCCEEDED');
  expect(receipt.transaction.targetId).toBe(rental.id);
  expect(timeline.map((event) => event.eventType)).toEqual(
    expect.arrayContaining(['CREATED', 'PAYMENT_SUCCEEDED']),
  );

  const reservedSlot = sellerSlots.items.find((slot) => slot.id === availability.id);
  expect(reservedSlot?.status).toBe('RESERVED');
  expect(new Date(reservedSlot!.startAt).getTime()).toBe(
    new Date(rental.bookingStartAt!).getTime(),
  );
  expect(new Date(reservedSlot!.endAt).getTime()).toBe(new Date(rental.bookingEndAt!).getTime());
  expect(
    sellerSlots.items.filter((slot) => slot.status === 'AVAILABLE' && slot.id !== availability.id),
  ).toEqual(
    expect.arrayContaining([expect.objectContaining({ assetId: LISTING_ID, status: 'AVAILABLE' })]),
  );

  const conflictBuyer = await apiLogin(page, conflictBuyerAccount);
  const conflictResponse = await page.request.post(`${API}/rentals`, {
    headers: authHeaders(conflictBuyer),
    data: {
      availabilityId: availability.id,
      startAt: rental.bookingStartAt,
      endAt: rental.bookingEndAt,
      notes: 'Percobaan booking kedua pada slot yang sudah dikunci.',
    },
  });
  expect(conflictResponse.status()).toBe(409);
  expect((await conflictResponse.json()).message).toMatch(
    /not available|no longer available|must be available/i,
  );

  await capture(page, testInfo, 'direct-booking-tracking');
});
