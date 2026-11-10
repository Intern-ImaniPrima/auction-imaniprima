import { APIResponse, Page, expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { fillDateTime } from './helpers/date-time';

const PASSWORD = 'ImaniPrima@2026';
const API = '/api/v1';
type Session = { tokens: { accessToken: string } };
async function data<T>(response: APIResponse): Promise<T> {
  expect(
    response.ok(),
    `${response.status()} ${response.url()} ${await response.text()}`,
  ).toBeTruthy();
  return (await response.json()).data as T;
}
async function login(page: Page, account: string): Promise<void> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email', { exact: true }).fill(`${account}@imaniprima.local`);
  await form.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).not.toHaveURL(/\/auth$/);
}
const wib = (value: Date) => new Date(+value + 7 * 3600000).toISOString().slice(0, 16);

test('paid single-unit extension refreshes both parties and wallet without reloading', async ({
  browser,
  request,
  baseURL,
}, info) => {
  test.setTimeout(90000);
  expect(new URL(baseURL!).port).toBe('4303');
  const sessions: Record<string, Session> = {};
  for (const name of ['buyer1', 'vendor1', 'admin1']) {
    sessions[name] = await data<Session>(
      await request.post(`${API}/auth/login`, {
        data: { email: `${name}@imaniprima.local`, password: PASSWORD },
      }),
    );
  }
  const headers = (name: string) => ({
    Authorization: `Bearer ${sessions[name].tokens.accessToken}`,
  });
  const category = await data<{ id: string }>(
    await request.post(`${API}/categories`, {
      headers: headers('admin1'),
      data: {
        name: 'Synthetic browser rental',
        slug: `browser-${randomUUID()}`,
        durationUnit: 'hour',
      },
    }),
  );
  const asset = await data<{ id: string }>(
    await request.post(`${API}/assets`, {
      headers: headers('vendor1'),
      data: {
        categoryId: category.id,
        name: `QA one-unit resource ${randomUUID().slice(0, 8)}`,
        assetType: 'OTHER',
        baseLocation: 'Jakarta',
        totalQuantity: 1,
        defaultPriceAmount: 100000,
        depositAmount: 50000,
      },
    }),
  );
  const submitted = await data<{ status: string }>(
    await request.patch(`${API}/assets/${asset.id}/submit`, { headers: headers('vendor1') }),
  );
  if (submitted.status === 'PENDING_APPROVAL')
    await data(
      await request.patch(`${API}/assets/${asset.id}/review`, {
        headers: headers('admin1'),
        data: {
          decision: 'APPROVE',
          reviewNote: 'Synthetic browser test, not a commercial service.',
        },
      }),
    );
  const day = new Date(Date.now() + 7 * 86400000);
  day.setUTCHours(0, 0, 0, 0);
  const startAt = new Date(+day + 2 * 3600000),
    endAt = new Date(+day + 4 * 3600000);
  const extendedEnd = new Date(+endAt + 3600000);
  const slot = await data<{ id: string }>(
    await request.post(`${API}/assets/${asset.id}/availabilities`, {
      headers: headers('vendor1'),
      data: {
        startAt: day.toISOString(),
        endAt: new Date(+day + 2 * 86400000).toISOString(),
        priceAmount: 100000,
        status: 'AVAILABLE',
      },
    }),
  );
  const rental = await data<{ id: string }>(
    await request.post(`${API}/rentals`, {
      headers: headers('buyer1'),
      data: {
        availabilityId: slot.id,
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        quantity: 1,
      },
    }),
  );
  await data(
    await request.post(`${API}/wallet/top-ups`, {
      headers: { ...headers('buyer1'), 'Idempotency-Key': randomUUID() },
      data: { amount: 1000000, currency: 'IDR' },
    }),
  );
  await data(
    await request.post(`${API}/payments`, {
      headers: { ...headers('buyer1'), 'Idempotency-Key': randomUUID() },
      data: { targetType: 'RENTAL_ORDER', targetId: rental.id },
    }),
  );
  const balanceBefore = await data<{ balance: number }>(
    await request.get(`${API}/wallet/me`, { headers: headers('buyer1') }),
  );
  const buyer = await browser.newContext({ ...info.project.use, baseURL });
  const seller = await browser.newContext({ ...info.project.use, baseURL });
  try {
    const buyerPage = await buyer.newPage(),
      sellerPage = await seller.newPage();
    await login(buyerPage, 'buyer1');
    await login(sellerPage, 'vendor1');
    await buyerPage.goto(`/orders/rentals/${rental.id}`);
    await sellerPage.goto(`/orders/rentals/${rental.id}`);
    const walletLabel = buyerPage.locator('.wallet-summary strong');
    const rupiah = (amount: number) => `Rp ${new Intl.NumberFormat('id-ID').format(amount)}`;
    await expect(walletLabel).toHaveText(rupiah(balanceBefore.balance));
    const buyerPanel = buyerPage.locator('app-rental-change-panel');
    const sellerPanel = sellerPage.locator('app-rental-change-panel');
    await expect(sellerPanel.getByRole('heading', { name: 'Ubah jadwal' })).toBeVisible();
    await buyerPanel.getByRole('button', { name: 'Ajukan jadwal lain' }).click();
    await fillDateTime(buyerPanel, 'Selesai baru', wib(extendedEnd));
    await buyerPanel.getByRole('button', { name: 'Kirim pengajuan' }).click();
    await expect(buyerPanel.getByRole('button', { name: 'Tarik pengajuan' })).toBeVisible();
    await expect(sellerPanel.getByRole('button', { name: 'Terima jadwal baru' })).toBeVisible({
      timeout: 15000,
    });
    await buyerPage.screenshot({ path: info.outputPath('01-buyer-proposed.png'), fullPage: true });
    await sellerPage.screenshot({
      path: info.outputPath('02-seller-received-live.png'),
      fullPage: true,
    });
    await sellerPanel.getByRole('button', { name: 'Terima jadwal baru' }).click();
    await expect(sellerPanel.getByText('Jadwal baru berlaku.', { exact: false })).toBeVisible();
    await expect(buyerPanel.getByRole('button', { name: 'Tarik pengajuan' })).toHaveCount(0, {
      timeout: 15000,
    });
    await expect(buyerPanel.getByText('Diterima', { exact: true })).toBeVisible();
    const saved = await data<{ bookingEndAt: string; priceAmount: number }>(
      await request.get(`${API}/rentals/${rental.id}`, { headers: headers('buyer1') }),
    );
    expect(saved.bookingEndAt).toBe(extendedEnd.toISOString());
    expect(saved.priceAmount).toBe(300000);
    const balanceAfter = await data<{ balance: number }>(
      await request.get(`${API}/wallet/me`, { headers: headers('buyer1') }),
    );
    expect(balanceBefore.balance - balanceAfter.balance).toBe(100000);
    await expect(walletLabel).toHaveText(rupiah(balanceAfter.balance));
    await expect(buyerPanel.getByText(/Pengajuan terkirim\./)).toHaveCount(0);
    await expect(
      buyerPage.getByText('Jadwal saat transaksi dibuat', { exact: true }),
    ).toBeVisible();
    for (const page of [buyerPage, sellerPage]) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.evaluate(() => window.scrollTo(0, 0));
    }
    await buyerPage.screenshot({
      path: info.outputPath('03-buyer-accepted-live.png'),
      fullPage: true,
    });
    await sellerPage.screenshot({
      path: info.outputPath('04-seller-accepted.png'),
      fullPage: true,
    });
  } finally {
    await buyer.close();
    await seller.close();
  }
});
