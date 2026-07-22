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

async function capture(page: Page, path: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  await page.screenshot({ path, fullPage: true });
}

test('seller can inspect listings, dynamic category fields, and schedules', async ({
  page,
}, testInfo) => {
  await loginAsSeller(page);

  await expect(page.getByRole('heading', { name: 'Listing & jadwal' })).toBeVisible();
  await expect(page.getByText('Secure Document Courier Fleet')).toBeVisible();
  await expect(page.getByText('Warehouse Transit Slot')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Jelajahi Sewa' })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-listings.png'));

  await page.getByRole('button', { name: 'Tambah listing' }).click();
  const dialog = page.getByRole('dialog', { name: 'Tambahkan layanan' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Kategori').selectOption({ label: 'Sewa Peralatan' });
  await expect(dialog.getByText('Beban Maksimum')).toBeVisible();
  await expect(dialog.getByText('Lokasi Peralatan')).toBeVisible();
  await expect(dialog.getByText('Kondisi Peralatan')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-listing-form.png'));
  await dialog.getByTitle('Tutup').click();

  await page.locator('.workspace-tabs button').filter({ hasText: 'Jadwal' }).click();
  await expect(page.getByRole('heading', { name: 'Warehouse Transit Slot' })).toBeVisible();
  await expect(
    page.locator('.schedule-row .slot-status').filter({ hasText: 'Dipesan' }),
  ).toBeVisible();
  await expect(
    page.locator('.schedule-row .slot-status').filter({ hasText: 'Tersedia' }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-schedules.png'));
});
