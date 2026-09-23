import { expect, Page, test } from '@playwright/test';

async function loginAsSeller(page: Page): Promise<void> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');

  await form.getByLabel('Email').fill('vendor1@imaniprima.local');
  await form.getByLabel('Password').fill('ImaniPrima@2026');
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/assets$/);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test('seller starts daily work from an actionable summary', async ({ page }, testInfo) => {
  await loginAsSeller(page);
  await page.goto('/dashboard');

  await expect(page.getByRole('heading', { level: 1, name: /Selamat datang/ })).toBeVisible();

  const dailyBrief = page.locator('.seller-day-brief');
  await expect(dailyBrief.getByText('Prioritas hari ini')).toBeVisible();
  await expect(dailyBrief.getByRole('link', { name: 'Buka antrean kerja' })).toHaveAttribute(
    'href',
    '/orders',
  );
  await expect(dailyBrief.getByRole('link', { name: 'Atur listing & jadwal' })).toHaveAttribute(
    'href',
    '/assets',
  );
  await expect(
    page.getByRole('heading', { name: 'Selesaikan dari yang paling mendesak' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Listing terbaru' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Permintaan terbaru dari buyer' })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: testInfo.outputPath('seller-dashboard.png'), fullPage: true });
});
