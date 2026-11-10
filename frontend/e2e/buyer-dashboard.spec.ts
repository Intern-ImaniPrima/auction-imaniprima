import { expect, Page, test } from '@playwright/test';

const PASSWORD = 'ImaniPrima@2026';

async function loginAsBuyer(page: Page): Promise<void> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');

  await form.getByLabel('Email').fill('buyer1@imaniprima.local');
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/beranda$/);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test('buyer dashboard continues real account activity', async ({ page }, testInfo) => {
  await loginAsBuyer(page);

  const [ordersResponse, rentalsResponse, requestsResponse, walletResponse] = await Promise.all([
    page.waitForResponse((response) => response.url().includes('/orders/me?limit=50')),
    page.waitForResponse((response) => response.url().includes('/rentals/me?limit=50')),
    page.waitForResponse((response) => response.url().includes('/service-requests/me?limit=50')),
    page.waitForResponse((response) => response.url().endsWith('/wallet/me')),
    page.goto('/dashboard'),
  ]);

  expect(ordersResponse.ok()).toBeTruthy();
  expect(rentalsResponse.ok()).toBeTruthy();
  expect(requestsResponse.ok()).toBeTruthy();
  expect(walletResponse.ok()).toBeTruthy();

  await expect(page.getByRole('heading', { level: 1, name: /Selamat datang/ })).toBeVisible();
  await expect(page.locator('.buyer-resume')).toBeVisible();
  await expect(page.getByRole('main').getByText('Saldo wallet')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Pilih cara mendapatkan layanan' })).toBeVisible();
  const transactionChoices = page.locator('.buyer-start');
  await expect(transactionChoices.getByRole('link', { name: /Sewa langsung/ })).toHaveAttribute(
    'href',
    '/rentals',
  );
  await expect(transactionChoices.getByRole('link', { name: /Lelang balik/ })).toHaveAttribute(
    'href',
    '/buyer/requests',
  );
  await expect(page.getByRole('heading', { name: 'Pesanan terbaru' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Permintaan terbaru' })).toBeVisible();
  await expect(page.locator('.dashboard-feedback')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: testInfo.outputPath('buyer-dashboard.png'), fullPage: true });
});
