import { expect, Page, test } from '@playwright/test';

const PASSWORD = 'ImaniPrima@2026';
const VERIFICATION_ID = '80000000-0000-4000-8000-000000000091';

function apiData<T>(data: T) {
  return { success: true, message: 'OK', data };
}

async function loginAsSeller(page: Page): Promise<Record<string, unknown>> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill('vendor1@imaniprima.local');
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/assets$/);

  const user = await page.evaluate(() => {
    const storedUser = localStorage.getItem('auction_session_user');
    if (!storedUser) throw new Error('Authenticated seller session was not found.');
    const user = JSON.parse(storedUser);
    user.verificationStatus = 'UNVERIFIED';
    return user;
  });
  await page.route('**/api/v1/auth/session', async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    payload.data.user.verificationStatus = 'UNVERIFIED';
    await route.fulfill({ response, json: payload });
  });
  return user;
}

function pendingRequest(userId: string) {
  return {
    id: VERIFICATION_ID,
    userId,
    status: 'PENDING',
    documentType: 'COMPANY_LEGAL_DOCUMENT',
    documentNumber: 'NIB-778899',
    documentUrl: 'storage://verifications/legal-seller.pdf',
    documentOriginalName: 'legal-seller.pdf',
    documentMimeType: 'application/pdf',
    documentSizeBytes: 26,
    companyName: 'PT Seller Logistik Utama',
    submittedNote: 'Dokumen legal untuk aktivasi akun seller.',
    reviewNote: null,
    reviewerId: null,
    reviewedAt: null,
    createdAt: '2026-07-27T04:00:00.000Z',
    updatedAt: '2026-07-27T04:00:00.000Z',
  };
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test('seller uploads a KYB document and downloads it from verification history', async ({
  page,
}, testInfo) => {
  const user = await loginAsSeller(page);
  const requests: Array<ReturnType<typeof pendingRequest>> = [];
  let uploadRequests = 0;

  await page.route('**/api/v1/verifications/me', (route) =>
    route.fulfill({ json: apiData(requests) }),
  );
  await page.route('**/api/v1/users/me', (route) =>
    route.fulfill({
      json: apiData({
        ...user,
        verificationStatus: requests.length ? 'PENDING' : 'UNVERIFIED',
      }),
    }),
  );
  await page.route('**/api/v1/verifications/upload', async (route) => {
    uploadRequests += 1;
    expect(route.request().method()).toBe('POST');
    expect(route.request().headers()['content-type']).toContain('multipart/form-data');

    const body = route.request().postDataBuffer()?.toString('utf8') || '';
    expect(body).toContain('legal-seller.pdf');
    expect(body).toContain('NIB-778899');
    expect(body).toContain('PT Seller Logistik Utama');

    const request = pendingRequest(String(user['id']));
    requests.unshift(request);
    await route.fulfill({ status: 201, json: apiData(request) });
  });
  await page.route(`**/api/v1/verifications/${VERIFICATION_ID}/document`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/pdf',
      headers: { 'Content-Disposition': 'attachment; filename="legal-seller.pdf"' },
      body: Buffer.from('%PDF-1.4 verification document'),
    }),
  );

  await page.goto('/verifications');

  await expect(page.getByRole('heading', { name: 'Verifikasi KYB' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Belum diajukan' })).toBeVisible();
  await expect(
    page.getByText('Dokumen disimpan secara privat untuk keperluan verifikasi akun.'),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('verification-form.png'),
    fullPage: true,
  });

  await page.getByLabel('Nomor dokumen').fill('NIB-778899');
  await page.getByLabel('Nama badan usaha').fill('PT Seller Logistik Utama');
  await page
    .getByLabel('Catatan pengajuan Opsional')
    .fill('Dokumen legal untuk aktivasi akun seller.');
  await page.locator('input[type="file"]').setInputFiles({
    name: 'legal-seller.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4 legal seller data'),
  });

  await expect(page.getByText('legal-seller.pdf')).toBeVisible();
  await page.getByRole('button', { name: 'Kirim pengajuan' }).click();

  await expect(
    page.getByText('Dokumen berhasil dikirim dan masuk ke antrean peninjauan.'),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sedang ditinjau' })).toBeVisible();
  await expect(page.getByText('PT Seller Logistik Utama')).toBeVisible();
  expect(uploadRequests).toBe(1);
  await expectNoHorizontalOverflow(page);

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Unduh dokumen' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('legal-seller.pdf');

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('verification-workspace.png'),
    fullPage: true,
  });
});
