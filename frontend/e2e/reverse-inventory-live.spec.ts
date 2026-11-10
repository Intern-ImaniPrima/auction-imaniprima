import { APIResponse, expect, Page, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type {
  Asset,
  Auction,
  AuthData,
  Bid,
  Category,
  Order,
  ServiceRequest,
} from '../src/app/core/models';
import { wibDateTime } from '../src/app/core/wib-date-time';
import { fillDateTime } from './helpers/date-time';

const API = 'http://127.0.0.1:4300/api/v1';
const PASSWORD = 'ImaniPrima@2026';
const headers = (session: AuthData) => ({ Authorization: `Bearer ${session.tokens.accessToken}` });
async function data<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), `HTTP ${response.status()} ${new URL(response.url()).pathname}`).toBe(true);
  return (await response.json()).data as T;
}
async function login(page: Page, account: string): Promise<AuthData> {
  await page.goto('/auth');
  await page.getByLabel('Email', { exact: true }).fill(`${account}@imaniprima.local`);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  const response = page.waitForResponse(
    (response) => response.url().endsWith('/auth/login') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  const session = await data<AuthData>(await response);
  await expect(page).not.toHaveURL(/\/auth$/);
  return session;
}

test('live internal asset registration, alternative WIB offer, Buyer award, payment and Seller readiness', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(120000);
  if (new URL(info.project.use.baseURL!).port !== '4300')
    throw new Error('Local development QA only');
  const marker = `QA Internal 19Okt ${info.project.name} ${randomUUID().slice(0, 6)}`;
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const admin = await data<AuthData>(
    await page.request.post(`${API}/auth/login`, {
      data: { email: 'admin1@imaniprima.local', password: PASSWORD },
    }),
  );
  const buyer = await data<AuthData>(
    await page.request.post(`${API}/auth/login`, {
      data: { email: 'buyer1@imaniprima.local', password: PASSWORD },
    }),
  );
  expect(admin.tokens).toBeTruthy();
  const category = await data<Category>(
    await page.request.post(`${API}/categories`, {
      headers: headers(admin),
      data: {
        name: marker,
        slug: `qa-internal-${randomUUID()}`,
        durationUnit: 'hour',
        description: 'Data sintetis pengujian aset internal, bukan layanan komersial.',
      },
    }),
  );
  const day = wibDateTime(Date.now() + 10 * 86400000).slice(0, 10);
  const offeredDay = wibDateTime(Date.now() + 11 * 86400000).slice(0, 10);
  const request = await data<ServiceRequest>(
    await page.request.post(`${API}/service-requests`, {
      headers: headers(buyer),
      data: {
        categoryId: category.id,
        requestType: 'OTHER',
        title: marker,
        description: 'Permintaan sintetis untuk QA mentor.',
        originLocation: 'Jakarta',
        startAt: `${day}T09:00:00+07:00`,
        endAt: `${day}T17:00:00+07:00`,
        maxBudget: 50000,
        currency: 'IDR',
        status: 'OPEN',
        requestedAttributeValues: [],
      },
    }),
  );
  let auction = await data<Auction>(
    await page.request.post(`${API}/auctions`, {
      headers: headers(buyer),
      data: {
        serviceRequestId: request.id,
        title: marker,
        auctionType: 'REVERSE',
        startAt: new Date(Date.now() - 60000).toISOString(),
        endAt: new Date(Date.now() + 2 * 86400000).toISOString(),
        startingPrice: 50000,
        currency: 'IDR',
      },
    }),
  );
  auction = await data<Auction>(
    await page.request.patch(`${API}/auctions/${auction.id}/publish`, { headers: headers(buyer) }),
  );
  const seller = await login(page, 'vendor1');
  await page.goto(`/seller/requests/${auction.id}/bid`);
  let offer = page.getByRole('dialog', { name: 'Ajukan penawaran' });
  await offer.getByLabel('Harga total penawaran').fill('40000');
  await offer
    .getByLabel('Catatan penawaran')
    .fill('Data QA sintetis. Harga total termasuk kesiapan aset, bukan seluruh kalender.');
  await offer.getByLabel('Tawarkan waktu alternatif').check();
  await fillDateTime(offer, 'Mulai layanan', `${offeredDay}T09:17`);
  await fillDateTime(offer, 'Selesai layanan', `${offeredDay}T17:30`);
  await offer.getByRole('button', { name: 'Buat aset baru' }).click();
  const creator = page.getByRole('dialog', { name: 'Buat aset baru' });
  await expect(creator.getByRole('radio', { name: new RegExp(marker) })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await creator.getByRole('button', { name: /^Lanjut$/ }).click();
  await creator.getByLabel('Nama aset', { exact: true }).fill(marker);
  await creator.getByRole('button', { name: 'Provinsi', exact: true }).click();
  for (let index = 0; index < 4; index++) {
    await page
      .getByRole('dialog', { name: /^Pilih/ })
      .locator('.options button')
      .first()
      .click();
  }
  await creator.getByLabel('Alamat lengkap').fill('Jalan Pengujian Sintetis Nomor 19');
  await creator.getByRole('button', { name: /^Lanjut$/ }).click();
  await creator.getByRole('button', { name: /^Lanjut$/ }).click();
  await page.screenshot({
    path: info.outputPath('01-create-internal-resource.png'),
    fullPage: false,
  });
  const createdResponse = page.waitForResponse(
    (response) => response.url().endsWith('/assets') && response.request().method() === 'POST',
  );
  await creator.getByRole('button', { name: 'Simpan aset', exact: true }).click();
  const asset = await data<Asset>(await createdResponse);
  expect(asset.status).toBe('INVENTORY');
  offer = page.getByRole('dialog', { name: 'Ajukan penawaran' });
  await expect(offer.getByLabel('Listing yang ditawarkan')).toHaveValue(asset.id);
  await expect(offer.getByLabel('Harga total penawaran')).toHaveValue('40000');
  await expect(offer.getByLabel('Catatan penawaran')).toHaveValue(
    'Data QA sintetis. Harga total termasuk kesiapan aset, bukan seluruh kalender.',
  );
  await expect(offer.getByLabel('Jam Mulai layanan', { exact: true })).toHaveValue('09');
  await expect(offer.getByLabel('Menit Mulai layanan', { exact: true })).toHaveValue('17');
  await page.screenshot({ path: info.outputPath('02-return-to-offer.png'), fullPage: false });
  await offer.locator('.offer-time').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('02b-wib-service-schedule.png'), fullPage: false });
  await offer.getByRole('checkbox', { name: /^Saya memastikan/ }).check();
  const bidResponse = page.waitForResponse(
    (response) => response.url().endsWith('/bids') && response.request().method() === 'POST',
  );
  await offer.getByRole('button', { name: 'Kirim penawaran', exact: true }).click();
  const bid = await data<Bid>(await bidResponse);
  expect(bid.offeredStartAt).toBe(`${offeredDay}T02:17:00.000Z`);
  const privateAccess = await page.request.get(`${API}/assets/${asset.id}`, {
    headers: headers(buyer),
  });
  expect(privateAccess.status()).toBe(403);
  const buyerContext = await browser.newContext({
    baseURL: 'http://127.0.0.1:4300',
    viewport: info.project.use.viewport,
    timezoneId: 'America/Los_Angeles',
  });
  try {
    const buyerPage = await buyerContext.newPage();
    await login(buyerPage, 'buyer1');
    await buyerPage.goto(`http://127.0.0.1:4300/auctions/${auction.id}`);
    const card = buyerPage.locator('.bid-card').filter({ hasText: marker });
    await card.getByRole('button', { name: 'Pilih seller', exact: true }).click();
    await buyerPage.screenshot({ path: info.outputPath('03-buyer-review.png'), fullPage: true });
    const awardResponse = buyerPage.waitForResponse((response) =>
      response.url().endsWith('/select-winner'),
    );
    await card.getByRole('button', { name: 'Ya, pilih', exact: true }).click();
    const awarded = await data<Auction>(await awardResponse);
    const orderId = awarded.order!.id;
    await data(
      await page.request.post(`${API}/payments`, {
        headers: { ...headers(buyer), 'Idempotency-Key': randomUUID() },
        data: { targetType: 'AUCTION_ORDER', targetId: orderId },
      }),
    );
    await page.goto(`/orders/${orderId}`);
    const ack = page.getByRole('button', { name: /Konfirmasi kesiapan/ }).first();
    await ack.click();
    await expect(page.getByText('Seller mengonfirmasi kesiapan', { exact: true })).toBeVisible();
    const order = await data<Order>(
      await page.request.get(`${API}/orders/${orderId}`, { headers: headers(seller) }),
    );
    expect(order.sellerAcknowledgedAt).toBeTruthy();
    await page.screenshot({ path: info.outputPath('04-seller-readiness.png'), fullPage: true });
    await info.attach('qa-references', {
      body: JSON.stringify(
        {
          marker,
          accounts: ['Vendor Demo 1', 'Buyer Demo 1', 'Admin Demo 1'],
          categoryId: category.id,
          requestId: request.id,
          auctionId: auction.id,
          assetId: asset.id,
          bidId: bid.id,
          orderId,
          offeredStartAt: bid.offeredStartAt,
          offeredEndAt: bid.offeredEndAt,
          status: order.status,
        },
        null,
        2,
      ),
      contentType: 'application/json',
    });
  } finally {
    await buyerContext.close();
  }
  expect(errors).toEqual([]);
});
