import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { APIResponse, expect, Response as BrowserResponse, test } from '@playwright/test';
import { fillDateTime } from './helpers/date-time';
import type {
  Asset,
  AuthData,
  Availability,
  Category,
  PageResult,
  Payment,
  PaymentReceipt,
  RentalOrder,
  Wallet,
} from '../src/app/core/models';
import type { RentalCatalogPage } from '../src/app/core/rental-api.service';

const API = process.env['E2E_API_BASE_URL'] || 'http://127.0.0.1:4402/api/v1';
const target = new URL(API);
if (!['localhost', '127.0.0.1'].includes(target.hostname) || target.port !== '4402') {
  throw new Error('Generic rental live writes are restricted to the isolated UAT container.');
}
const PASSWORD = 'ImaniPrima@2026';
let admin: AuthData;
let seller: AuthData;
const headers = (session: AuthData) => ({ Authorization: `Bearer ${session.tokens.accessToken}` });

async function data<T>(response: APIResponse | BrowserResponse): Promise<T> {
  expect(response.ok(), `${response.status()} ${response.url()}`).toBeTruthy();
  return (await response.json()).data as T;
}

function localDateTime(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)!.value;
  return `${value('year')}-${value('month')}-${value('day')}T${value('hour')}:${value('minute')}`;
}

test.use({ timezoneId: 'Asia/Jakarta' });
test.beforeAll(async ({ request }) => {
  for (const account of ['admin1', 'vendor1']) {
    const session = await data<AuthData>(
      await request.post(`${API}/auth/login`, {
        data: { email: `${account}@imaniprima.local`, password: PASSWORD },
      }),
    );
    if (account === 'admin1') admin = session;
    else seller = session;
  }
});

const verticals = [
  {
    name: 'venue',
    categorySlug: 'venue-rental',
    photo: 'venue-meeting-room.jpg',
    location: 'Jakarta Selatan',
    attributes: {
      'Tipe Ruang': 'MEETING_ROOM',
      'Kapasitas Ruangan': 20,
      Lokasi: 'Jakarta Selatan',
    },
    unitPrice: 150000,
    hours: 4,
    total: 600000,
    durationUnit: 'hour',
  },
  {
    name: 'equipment',
    categorySlug: 'equipment-rental',
    photo: 'heavy-equipment-forklift.jpg',
    location: 'Tangerang',
    attributes: {
      'Jenis Alat': 'FORKLIFT',
      'Beban Maksimum (ton)': 3,
      Merek: 'Toyota',
      Lokasi: 'Tangerang',
    },
    unitPrice: 2600000,
    hours: 20,
    total: 2600000,
    durationUnit: 'day',
  },
] as const;

for (const vertical of verticals) {
  test(`buyer books ${vertical.name} through the same generic rental engine`, async ({
    page,
  }, info) => {
    test.setTimeout(90_000);
    const marker = `${vertical.name}-${info.project.name}-${randomUUID().slice(0, 8)}`;
    const categories = await data<PageResult<Category>>(
      await page.request.get(`${API}/categories?includeAttributes=true&limit=100`, {
        headers: headers(admin),
      }),
    );
    const category = categories.items.find((item) => item.slug === vertical.categorySlug)!;
    expect(category.durationUnit).toBe(vertical.durationUnit);
    const listing = await data<Asset>(
      await page.request.post(`${API}/assets`, {
        headers: headers(seller),
        data: {
          name: `UAT ${marker}`,
          categoryId: category.id,
          assetType: 'OTHER',
          baseLocation: vertical.location,
          description: 'Data pengujian container. Bukan layanan komersial nyata.',
          terms: ['Pembayaran dan pemenuhan hanya untuk pengujian lokal.'],
          attributeValues: category
            .attributes!.filter((attribute) => attribute.isRequired && attribute.isActive)
            .map((attribute) => ({
              categoryAttributeId: attribute.id,
              value: (vertical.attributes as Record<string, string | number>)[attribute.label],
            })),
        },
      }),
    );
    expect(listing.status).toBe('DRAFT');
    await data(
      await page.request.post(`${API}/assets/${listing.id}/media`, {
        headers: headers(seller),
        multipart: {
          image: {
            name: vertical.photo,
            mimeType: 'image/jpeg',
            buffer: readFileSync(resolve('public/images/marketplace', vertical.photo)),
          },
        },
      }),
    );
    const start = new Date(Math.ceil((Date.now() + 48 * 3600000) / 1800000) * 1800000);
    const end = new Date(start.getTime() + vertical.hours * 3600000);
    const slot = await data<Availability>(
      await page.request.post(`${API}/assets/${listing.id}/availabilities`, {
        headers: headers(seller),
        data: {
          startAt: start.toISOString(),
          endAt: new Date(end.getTime() + 2 * 3600000).toISOString(),
          priceAmount: vertical.unitPrice,
          currency: 'IDR',
          notes: marker,
        },
      }),
    );
    const submitted = await data<Asset>(
      await page.request.patch(`${API}/assets/${listing.id}/submit`, { headers: headers(seller) }),
    );
    if (submitted.status === 'PENDING_APPROVAL') {
      const approved = await data<Asset>(
        await page.request.patch(`${API}/assets/${listing.id}/review`, {
          headers: headers(admin),
          data: {
            decision: 'APPROVE',
            reviewNote: 'Fixture UAT dengan kategori dan atribut generik.',
          },
        }),
      );
      expect(approved.status).toBe('ACTIVE');
    } else expect(submitted.status).toBe('ACTIVE');

    await page.goto('/auth');
    const form = page.locator('form.auth-form');
    await form
      .getByLabel('Email')
      .fill(`${info.project.name.includes('mobile') ? 'buyer2' : 'buyer1'}@imaniprima.local`);
    await form.getByLabel('Password').fill(PASSWORD);
    const loginResponse = page.waitForResponse(
      (response) =>
        response.url() === `${API}/auth/login` && response.request().method() === 'POST',
    );
    await form.getByRole('button', { name: 'Masuk', exact: true }).click();
    const buyer = await data<AuthData>(await loginResponse);
    let walletBefore = await data<Wallet>(
      await page.request.get(`${API}/wallet/me`, { headers: headers(buyer) }),
    );
    if (walletBefore.balance < vertical.total) {
      await data(
        await page.request.post(`${API}/wallet/top-ups`, {
          headers: { ...headers(buyer), 'Idempotency-Key': `uat-topup-${marker}` },
          data: {
            amount: vertical.total - walletBefore.balance + 500000,
            description: 'Saldo simulasi untuk pengujian vertikal UAT.',
          },
        }),
      );
      walletBefore = await data<Wallet>(
        await page.request.get(`${API}/wallet/me`, { headers: headers(buyer) }),
      );
    }
    await expect(page).toHaveURL(/\/peta$/);
    const catalog = await data<RentalCatalogPage>(
      await page.request.get(`${API}/rentals/catalog?q=${encodeURIComponent(listing.name)}`, {
        headers: headers(buyer),
      }),
    );
    expect(catalog.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ asset: expect.objectContaining({ id: listing.id }) }),
      ]),
    );
    await page.goto(`/rentals/${listing.id}`);
    await expect(page.getByRole('heading', { name: listing.name, exact: true })).toBeVisible();
    const image = page.locator('.listing-visual img');
    await expect(image).toBeVisible();
    await expect
      .poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
    await page.getByRole('tab', { name: 'Spesifikasi', exact: true }).click();
    for (const label of Object.keys(vertical.attributes))
      await expect(page.getByRole('tabpanel').getByText(label, { exact: true })).toBeVisible();
    await page.locator(`input[type="radio"][value="${slot.id}"]`).check();
    await fillDateTime(page.locator('main'), 'Mulai sewa', localDateTime(start));
    await fillDateTime(page.locator('main'), 'Selesai sewa', localDateTime(end));
    const bookingResponse = page.waitForResponse(
      (response) => response.url() === `${API}/rentals` && response.request().method() === 'POST',
    );
    await page.locator('form button.submit-button').click();
    const rental = await data<RentalOrder>(await bookingResponse);
    expect(rental.durationUnit).toBe(vertical.durationUnit);
    expect(rental.priceAmount).toBe(vertical.total);
    expect(rental.billableUnits).toBe(vertical.durationUnit === 'hour' ? 4 : 1);
    await expect(page).toHaveURL(new RegExp(`/checkout/rentals/${rental.id}$`));
    await page.getByRole('button', { name: 'Bayar sekarang' }).click();
    const paymentResponse = page.waitForResponse(
      (response) => response.url() === `${API}/payments` && response.request().method() === 'POST',
    );
    await page
      .getByRole('dialog', { name: 'Konfirmasi pembayaran' })
      .getByRole('button', { name: 'Konfirmasi dan bayar' })
      .click();
    const payment = await data<Payment>(await paymentResponse);
    expect(payment.status).toBe('SUCCEEDED');
    expect(payment.amount).toBe(vertical.total);
    await expect(
      page.getByRole('heading', { name: 'Pesanan sewa berhasil, jadwal sudah dikunci.' }),
    ).toBeVisible();
    const saved = await data<RentalOrder>(
      await page.request.get(`${API}/rentals/${rental.id}`, { headers: headers(buyer) }),
    );
    expect(saved.status).toBe('CONFIRMED');
    const walletAfter = await data<Wallet>(
      await page.request.get(`${API}/wallet/me`, { headers: headers(buyer) }),
    );
    expect(walletAfter.balance).toBe(walletBefore.balance - vertical.total);
    const receipt = await data<PaymentReceipt>(
      await page.request.get(`${API}/payments/receipts/RENTAL_ORDER/${rental.id}`, {
        headers: headers(buyer),
      }),
    );
    expect(receipt.payment.id).toBe(payment.id);
    const conflict = await page.request.post(`${API}/rentals`, {
      headers: headers(buyer),
      data: { availabilityId: slot.id, startAt: start.toISOString(), endAt: end.toISOString() },
    });
    expect(conflict.status()).toBe(409);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath(`${vertical.name}-paid.png`), fullPage: true });
    await info.attach('transaction', {
      body: JSON.stringify({
        marker,
        listingId: listing.id,
        rentalId: rental.id,
        paymentId: payment.id,
        categoryId: category.id,
      }),
      contentType: 'application/json',
    });
  });
}
