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

  // Seller summary since 2026-10-30: a time-of-day greeting, then tasks, requests and listings.
  await expect(
    page.getByRole('heading', { level: 1, name: /^Selamat (pagi|siang|sore|malam), / }),
  ).toBeVisible();
  const tasks = page.getByRole('region', { name: 'Perlu tindakan' });
  await expect(tasks.getByRole('link').first()).toHaveAttribute('href', '/orders');
  await expect(tasks.getByRole('link', { name: /Permintaan menunggu penawaran/ })).toHaveAttribute(
    'href',
    '/seller/requests',
  );
  await expect(page.getByRole('heading', { name: 'Permintaan terbaru' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Listing Anda' })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: testInfo.outputPath('seller-dashboard.png'), fullPage: true });
});
