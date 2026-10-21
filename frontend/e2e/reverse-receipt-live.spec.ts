import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';

const orderId = '320d9c02-51f6-4a0b-aa02-94b4f9aeee25';
test('existing three-hour paid reverse order stays unchanged and is readable in WIB', async ({
  page,
}, info) => {
  test.setTimeout(60000);
  if (new URL(info.project.use.baseURL!).origin !== 'http://127.0.0.1:4300')
    throw new Error('Local read-only QA only');
  const errors: string[] = [];
  const writes: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (
      /\/api\/v1\/(orders|bids|payments|wallets)(\/|\?)/.test(request.url()) &&
      request.method() !== 'GET'
    )
      writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  await page.goto('/auth');
  await page.getByLabel('Email', { exact: true }).fill('buyer1@imaniprima.local');
  await page.getByLabel('Password', { exact: true }).fill('ImaniPrima@2026');
  const login = page.waitForResponse(
    (response) => response.url().endsWith('/auth/login') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  const session = (await (await login).json()).data;
  await expect(page).not.toHaveURL(/\/auth$/);
  const fetchReceipt = async () => {
    const response = await page.request.get(`/api/v1/payments/receipts/AUCTION_ORDER/${orderId}`, {
      headers: { Authorization: `Bearer ${session.tokens.accessToken}` },
    });
    expect(response.ok(), `Receipt HTTP ${response.status()}`).toBe(true);
    const value = (await response.json()).data;
    expect(Number(value.payment.amount)).toBe(800000);
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
  };
  const before = await fetchReceipt();
  await page.goto(`/orders/${orderId}`);
  await expect(page.locator('.order-summary')).toContainText('3 jam layanan');
  await expect(page.locator('.order-summary')).toContainText('800.000');
  await expect(page.locator('.order-summary')).toContainText('1 paket untuk seluruh jadwal');
  await expect(page.locator('.snapshot-price')).not.toContainText('/ jam');
  await expect(page.locator('.order-summary')).toContainText(/09.00.*12.00/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('01-order-workspace.png'), fullPage: true });
  await page.goto(`/orders/${orderId}/receipt`);
  await expect(page.getByRole('heading', { name: 'Bukti Transaksi', exact: true })).toBeVisible();
  await expect(page.locator('.service-lines')).toContainText('3 jam');
  await expect(page.locator('.service-lines')).toContainText(
    '1 paket penawaran untuk seluruh jadwal',
  );
  await expect(page.locator('.payment-summary')).toContainText('800.000');
  await expect(page.locator('.service-lines')).toContainText(/09.00.*12.00/);
  expect(
    await page.locator('.issuer-logo').evaluate((el) => (el as HTMLImageElement).naturalWidth),
  ).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('02-payment-receipt.png'), fullPage: true });
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.receipt-toolbar')).toBeHidden();
  await expect(page.locator('.receipt-document')).toBeVisible();
  await page.screenshot({ path: info.outputPath('03-print-receipt.png'), fullPage: true });
  expect(await fetchReceipt()).toBe(before);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});
