import { expect, Page, test } from '@playwright/test';

test.use({ screenshot: 'off', trace: 'off', video: 'off' });

const buyer = {
  id: 'guide-qa-buyer',
  email: 'buyer@example.test',
  name: 'Buyer Contoh',
  roles: ['BUYER'],
  status: 'ACTIVE',
  verificationStatus: 'UNVERIFIED',
};

const vesselCategory = {
  id: 'vessel-category',
  slug: 'sewa-kapal',
  name: 'Sewa Kapal',
  durationUnit: 'day',
  status: 'ACTIVE',
  attributes: [
    {
      id: 'vessel-type',
      label: 'Jenis kapal',
      isRequired: true,
      isActive: true,
      options: { values: ['Kapal kargo', 'Kapal tunda'] },
      attributeType: {
        id: 'single-select',
        code: 'SINGLE_SELECT_SPEC',
        name: 'Pilihan tunggal',
        valueType: 'SINGLE_SELECT',
      },
    },
  ],
};

async function guideFixture(page: Page, authenticated: boolean) {
  let createdRequest: Record<string, unknown> | undefined;
  await page.route('**/api/v1/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname.slice('/api/v1'.length);
    let data: unknown = { items: [], meta: { total: 0, totalPages: 0, page: 1, limit: 20 } };
    if (pathname === '/auth/session') {
      if (!authenticated) return route.fulfill({ status: 401, json: { success: false } });
      data = { user: buyer, tokens: { accessToken: 'fixture-token', tokenType: 'Bearer' } };
    } else if (pathname === '/auth/me') data = buyer;
    else if (pathname === '/categories')
      data = {
        items: [vesselCategory],
        meta: { total: 1, totalPages: 1, page: 1, limit: 20 },
      };
    else if (pathname === '/meta/booking-policy')
      data = { userId: buyer.id, defaultCurrency: 'IDR' };
    else if (pathname === '/service-requests' && route.request().method() === 'POST') {
      const payload = route.request().postDataJSON();
      expect(payload.requireMatchingSpecs).toBe(true);
      createdRequest = {
        ...payload,
        id: 'guide-buyer-request',
        buyerId: buyer.id,
        category: vesselCategory,
      };
      data = createdRequest;
    } else if (pathname === '/service-requests/guide-buyer-request') data = createdRequest;
    else if (
      (pathname === '/auctions' && route.request().method() === 'POST') ||
      pathname === '/auctions/guide-auction/publish'
    ) {
      data = {
        id: 'guide-auction',
        auctionType: 'REVERSE',
        serviceRequestId: createdRequest?.['id'],
      };
    } else if (pathname === '/auth/mfa/status') data = { enabled: false, required: false };
    else if (pathname === '/verifications/me') data = [];
    else if (pathname === '/verifications/upload') {
      const multipart = route.request().postData() || '';
      expect(multipart).toContain('name="document"; filename="contoh-utama.pdf"');
      expect(multipart).toContain('name="attachments"; filename="contoh-pendukung.pdf"');
      expect(multipart).toContain('TAX_DOCUMENT');
      data = { id: 'synthetic-verification', documentType: 'PERSONAL_ID', status: 'PENDING' };
    }
    await route.fulfill({ json: { success: true, data } });
  });
  await page.routeWebSocket(/\/socket\.io\//, (socket) => {
    socket.onMessage((message) => {
      if (typeof message === 'string' && message.startsWith('40'))
        socket.send('40{"sid":"guide-test"}');
    });
    socket.send(
      '0{"sid":"guide-engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}',
    );
  });
}

test('opens the native file chooser and submits both verification documents', async ({
  page,
}, info) => {
  await guideFixture(page, true);
  await page.goto('/verifications');
  await expect(page.getByRole('heading', { name: 'Verifikasi KYC' })).toBeVisible();
  const target = page.locator('.select-file');
  const chooserPromise = page.waitForEvent('filechooser');
  await target.click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: 'contoh-utama.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4'),
  });
  await expect(page.getByText('contoh-utama.pdf')).toBeVisible();
  await page.getByRole('button', { name: 'Tambah dokumen pendukung' }).click();
  const supplementary = page.getByRole('group', { name: 'Dokumen pendukung 1' });
  await supplementary.getByLabel('Jenis dokumen').selectOption('TAX_DOCUMENT');
  await supplementary.getByLabel('File dokumen pendukung 1').setInputFiles({
    name: 'contoh-pendukung.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4'),
  });
  await supplementary.screenshot({ path: info.outputPath('guide-kyc.png') });
  await page.getByLabel('Nomor identitas').fill('CONTOH QA');
  await page.getByRole('button', { name: 'Kirim pengajuan' }).click();
  await expect(
    page.getByText('Dokumen berhasil dikirim dan masuk ke antrean peninjauan.'),
  ).toBeVisible();
});

test('shows the registration form without prefilled credentials', async ({ page }, info) => {
  await guideFixture(page, false);
  await page.goto('/auth');
  await page.getByRole('tab', { name: 'Daftar akun' }).click();
  await expect(page.locator('#register-email')).toHaveValue('');
  await page.locator('form.auth-form').screenshot({ path: info.outputPath('guide-daftar.png') });
});

test('shows the current password step before issuing an authenticator QR', async ({
  page,
}, info) => {
  await guideFixture(page, true);
  await page.goto('/account/security');
  await page.getByRole('button', { name: 'Aktifkan', exact: true }).click();
  await expect(page.getByLabel('Verifikasi password saat ini')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Daftarkan autentikator' })).toBeVisible();
  await expect(page.getByAltText('QR pendaftaran autentikator')).toHaveCount(0);
  await page
    .locator('.security-card')
    .first()
    .screenshot({ path: info.outputPath('guide-mfa.png') });
});

test('keeps the Buyer on the location step when a destination is incomplete', async ({
  page,
}, info) => {
  await guideFixture(page, true);
  await page.goto('/buyer/requests/new');
  await page.locator('#request-category').selectOption(vesselCategory.id);
  const vesselType = page.locator('#request-attribute-vessel-type');
  await expect(vesselType.locator('option').first()).toHaveText('Pilih jenis kapal');
  await vesselType.selectOption('Kapal kargo');
  await page.locator('#request-title').fill('Kapal kargo untuk distribusi antarpulau');
  await page.locator('#request-description').fill('Angkutan muatan palet dengan akses pelabuhan.');
  await page.getByLabel('Tolak penawaran dengan spesifikasi berbeda').check();
  await page
    .locator('.dynamic-attributes')
    .screenshot({ path: info.outputPath('guide-lelang-layanan.png') });
  await page.getByRole('button', { name: /^Lanjut/ }).click();
  await expect(page.getByRole('heading', { name: 'Lokasi, jadwal, dan anggaran' })).toBeVisible();
  await page.getByLabel('Layanan memerlukan lokasi tujuan berbeda').check();
  await page.getByRole('button', { name: 'Periksa draf' }).click();
  await expect(page.getByText('Lengkapi wilayah dan alamat lokasi tujuan.')).toBeVisible();
  await page.getByLabel('Layanan memerlukan lokasi tujuan berbeda').uncheck();
  const locations = page.locator('.location-fields');
  await locations.evaluate((element) =>
    element.scrollIntoView({ block: 'end', behavior: 'instant' }),
  );
  await locations.screenshot({ path: info.outputPath('guide-lelang-lokasi.png') });
  await page.locator('#request-budget').fill('5000000');
  await page.getByRole('button', { name: 'Periksa draf' }).click();
  await expect(page.getByText('Spesifikasi harus sesuai.')).toBeVisible();
  await expect(page.getByText('Lengkapi wilayah dan alamat lokasi tujuan.')).toHaveCount(0);
  const review = page.locator('.review-specifications');
  await review.evaluate((element) =>
    element.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  await review.screenshot({ path: info.outputPath('guide-lelang-review.png') });
  const back = page
    .locator('.request-editor')
    .getByRole('button', { name: 'Kembali', exact: true });
  await back.click();
  await back.click();
  await expect(page.locator('#request-title')).toHaveValue(
    'Kapal kargo untuk distribusi antarpulau',
  );
  await expect(page.getByLabel('Tolak penawaran dengan spesifikasi berbeda')).toBeChecked();
  await page.getByRole('button', { name: /^Lanjut/ }).click();
  await page.getByRole('button', { name: 'Periksa draf' }).click();
  await page.getByRole('button', { name: 'Simpan & terbitkan' }).click();
  await expect(page).toHaveURL(/\/buyer\/requests\/guide-buyer-request$/);
  await expect(
    page.getByText('Permintaan sudah diterbitkan dan siap menerima penawaran Seller.'),
  ).toBeVisible();
});
