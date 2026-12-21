import { expect, Page, test } from '@playwright/test';
import { fillDateTime } from './helpers/date-time';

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

async function capture(page: Page, path: string, fullPage = true): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  await page.screenshot({ path, fullPage });
}

test('seller can inspect listings, dynamic category fields, and schedules', async ({
  page,
}, testInfo) => {
  await loginAsSeller(page);

  await expect(page.getByRole('heading', { name: 'Produk & jadwal' })).toBeVisible();
  await expect(page.locator('.listing-summary')).toContainText('tayang');
  await expect(page.locator('.listing-summary')).toContainText('periode bisa dipesan');
  await expect(page.getByText('Secure Document Courier Fleet')).toBeVisible();
  await expect(page.getByText('Warehouse Transit & Cross-Dock Service')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Jelajahi Sewa' })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-listings.png'));

  await page.getByRole('button', { name: 'Tambah produk' }).click();
  const dialog = page.getByRole('dialog', { name: 'Buat produk baru' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Pilih jenis layanan yang akan ditawarkan')).toBeVisible();
  await dialog.getByRole('button', { name: 'Lanjut' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Pilih satu kategori');
  await dialog.getByRole('radio', { name: /Heavy Equipment Rental/ }).click();
  await dialog.getByRole('button', { name: 'Lanjut' }).click();

  await expect(dialog.getByText('Jelaskan layanan kepada Buyer')).toBeVisible();
  await dialog.getByRole('button', { name: 'Lanjut' }).click();
  await expect(dialog.getByText('Nama produk minimal 2 karakter.')).toBeVisible();
  await expect(dialog.getByText('Lengkapi wilayah dan alamat jalan.')).toBeVisible();
  await expect(dialog.getByText('Isi tarif dasar minimal Rp1.')).toBeVisible();
  await dialog.getByLabel('Nama produk').fill('Forklift Gudang Produksi');
  await dialog
    .getByLabel('Deskripsi')
    .fill('Forklift diesel dan operator untuk pemindahan material produksi perusahaan.');
  // Indonesian address: Province -> Regency/City -> District -> Village, then the street.
  await dialog.getByRole('button', { name: 'Provinsi', exact: true }).click();
  const addressDialog = page.locator('dialog[open]').last();
  await addressDialog.getByRole('button', { name: 'DKI Jakarta', exact: true }).click();
  await addressDialog
    .getByRole('button', { name: 'Kota Administrasi Jakarta Selatan', exact: true })
    .click();
  await addressDialog.getByRole('button', { name: 'Kebayoran Baru', exact: true }).click();
  await addressDialog.getByRole('button', { name: 'Senayan', exact: true }).click();
  await dialog.getByLabel('Alamat lengkap').fill('Jalan Asia Afrika 8, gudang produksi');
  await dialog.getByLabel(/^Tarif dasar per/).fill('1500000');
  await dialog.getByLabel('Area layanan').fill('Jabodetabek');
  await dialog.getByRole('button', { name: 'Lanjut' }).click();

  await expect(dialog.getByText('Jenis Alat')).toBeVisible();
  await expect(dialog.getByText('Beban Maksimum (ton)')).toBeVisible();
  await expect(dialog.getByText('Merek')).toBeVisible();
  await expect(dialog.getByText('Lokasi')).toBeVisible();
  await dialog.getByLabel('Jenis Alat').selectOption('FORKLIFT');
  await dialog.getByLabel('Beban Maksimum (ton)').fill('5');
  await dialog.getByLabel('Merek').fill('Toyota');
  await dialog.getByLabel('Lokasi').fill('Gudang Jakarta Selatan');
  await dialog.getByLabel('Spesifikasi').fill('Forklift diesel dengan operator bersertifikat.');
  await dialog.getByRole('button', { name: 'Lanjut' }).click();

  await expect(dialog.getByText('Periksa draf sebelum disimpan')).toBeVisible();
  await expect(dialog.getByText('Forklift Gudang Produksi')).toBeVisible();
  await expect(dialog.getByText('5/5 terisi')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-listing-wizard-review.png'));

  let createdListing: Record<string, unknown> = {};
  await page.route('**/api/v1/assets', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback();
      return;
    }
    const payload = route.request().postDataJSON() as Record<string, unknown>;
    createdListing = {
      id: '20000000-0000-4000-8000-000000000099',
      ownerId: '10000000-0000-4000-8000-000000000003',
      ...payload,
      status: 'DRAFT',
      createdAt: '2026-09-08T02:00:00.000Z',
      updatedAt: '2026-09-08T02:00:00.000Z',
      media: [],
      attributeValues: [],
      category: {
        id: payload['categoryId'],
        name: 'Heavy Equipment Rental',
        slug: 'equipment-rental',
        durationUnit: 'day',
        status: 'ACTIVE',
      },
    };
    await route.fulfill({
      status: 201,
      json: { success: true, message: 'Created', data: createdListing },
    });
  });
  await dialog.getByRole('button', { name: 'Simpan draf' }).click();
  const successDialog = page.getByRole('dialog', { name: 'Lanjutkan persiapan produk' });
  await expect(successDialog).toBeVisible();
  await expect(successDialog.getByText('Draf berhasil dibuat')).toBeVisible();
  await expect(successDialog.getByRole('button', { name: 'Lengkapi produk' })).toBeVisible();
  await capture(page, testInfo.outputPath('seller-listing-wizard-success.png'));
  const createdId = String(createdListing['id']);
  await page.route(`**/api/v1/assets/${createdId}`, (route) =>
    route.fulfill({ json: { success: true, message: 'OK', data: createdListing } }),
  );
  await page.route(`**/api/v1/assets/${createdId}/availabilities?*`, (route) =>
    route.fulfill({
      json: {
        success: true,
        message: 'OK',
        data: {
          items: [],
          meta: { page: 1, limit: 100, total: 0, totalPages: 0 },
        },
      },
    }),
  );
  await successDialog.getByRole('button', { name: 'Lengkapi produk' }).click();
  await expect(page).toHaveURL(new RegExp(`/assets/${createdId}\\?setup=1$`));
  await expect(page.getByRole('heading', { name: 'Forklift Gudang Produksi' })).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Lengkapi produk, selangkah demi selangkah' }),
  ).toContainText('0/4 langkah selesai');
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-wizard-to-setup.png'));
  await page.getByRole('link', { name: 'Kembali ke Produk & Jadwal' }).click();

  await page.locator('.workspace-tabs button').filter({ hasText: 'Jadwal' }).click();
  await page
    .locator('.asset-selector button')
    .filter({ hasText: 'Warehouse Transit & Cross-Dock Service' })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Warehouse Transit & Cross-Dock Service' }),
  ).toBeVisible();
  await expect(page.locator('.schedule-context')).toContainText('jadwal bisa dipesan');
  await expect(
    page.locator('.schedule-row .slot-status').filter({ hasText: 'Dipesan' }),
  ).toBeVisible();
  await expect(
    page.locator('.schedule-row .slot-status').filter({ hasText: 'Tersedia' }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-schedules.png'));

  await page.getByRole('button', { name: 'Tambah jadwal' }).click();
  const scheduleDialog = page.getByRole('dialog', { name: 'Tambah jadwal' });
  await fillDateTime(scheduleDialog, 'Tersedia mulai', '2099-12-01T09:00');
  await fillDateTime(scheduleDialog, 'Tersedia sampai', '2099-12-01T17:00');
  await scheduleDialog.getByLabel(/^Tarif per/).fill('0');
  await scheduleDialog.getByRole('button', { name: 'Tambah jadwal' }).click();
  await expect(scheduleDialog.getByRole('alert')).toContainText(
    'Tarif jadwal tersedia harus lebih besar dari nol.',
  );
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-schedule-validation.png'), false);
  await scheduleDialog.getByRole('button', { name: 'Batal' }).click();
});
