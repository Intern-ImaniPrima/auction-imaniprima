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

  // The task list leads; there is no separate hero band repeating its counts.
  await expect(page.locator('.seller-day-brief')).toHaveCount(0);
  await expect(page.locator('.work-list a').first()).toHaveAttribute('href', '/orders');
  await expect(
    page.getByRole('heading', { name: 'Selesaikan dari yang paling mendesak' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Listing terbaru' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Permintaan terbaru dari buyer' })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: testInfo.outputPath('seller-dashboard.png'), fullPage: true });
});
