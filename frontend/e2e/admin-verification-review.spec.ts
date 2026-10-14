import { expect, Page, test } from '@playwright/test';

const PASSWORD = 'ImaniPrima@2026';
const VERIFICATION_ID = '80000000-0000-4000-8000-000000000081';
const REVIEWED_ID = '80000000-0000-4000-8000-000000000082';

function apiData<T>(data: T) {
  return { success: true, message: 'OK', data };
}

function pageData<T>(items: T[]) {
  return {
    items,
    meta: {
      page: 1,
      limit: 100,
      total: items.length,
      totalPages: items.length ? 1 : 0,
    },
  };
}

function pendingRequest() {
  return {
    id: VERIFICATION_ID,
    userId: '20000000-0000-4000-8000-000000000081',
    status: 'PENDING',
    documentType: 'COMPANY_LEGAL_DOCUMENT',
    documentNumber: 'NIB-99887766',
    documentUrl: 'storage://verifications/legal-seller-kargo.pdf',
    documentOriginalName: 'legal-seller-kargo.pdf',
    documentMimeType: 'application/pdf',
    documentSizeBytes: 48_700,
    companyName: 'PT Seller Kargo Nusantara',
    submittedNote: 'Aktivasi akun untuk menawarkan layanan logistik antarkota.',
    reviewNote: null,
    reviewerId: null,
    reviewedAt: null,
    createdAt: '2026-07-28T02:15:00.000Z',
    updatedAt: '2026-07-28T02:15:00.000Z',
    user: {
      id: '20000000-0000-4000-8000-000000000081',
      name: 'Seller Kargo Nusantara',
      email: 'seller.kargo@example.com',
      verificationStatus: 'PENDING',
      status: 'ACTIVE',
    },
    reviewer: null,
  };
}

function approvedRequest() {
  return {
    ...pendingRequest(),
    id: REVIEWED_ID,
    userId: '20000000-0000-4000-8000-000000000082',
    status: 'APPROVED',
    documentType: 'PERSONAL_ID',
    documentNumber: '317400001122',
    documentOriginalName: 'identitas-buyer.png',
    documentMimeType: 'image/png',
    documentSizeBytes: 86_200,
    companyName: null,
    submittedNote: 'Verifikasi transaksi bernilai tinggi.',
    reviewNote: 'Identitas sesuai dengan dokumen yang diajukan.',
    reviewerId: '30000000-0000-4000-8000-000000000001',
    reviewedAt: '2026-07-27T08:30:00.000Z',
    createdAt: '2026-07-27T07:45:00.000Z',
    updatedAt: '2026-07-27T08:30:00.000Z',
    user: {
      id: '20000000-0000-4000-8000-000000000082',
      name: 'Buyer Proyek Infrastruktur',
      email: 'buyer.proyek@example.com',
      verificationStatus: 'VERIFIED',
      status: 'ACTIVE',
    },
    reviewer: {
      id: '30000000-0000-4000-8000-000000000001',
      name: 'Admin Demo 1',
      email: 'admin1@imaniprima.local',
    },
  };
}

async function loginAsAdmin(page: Page): Promise<void> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill('admin1@imaniprima.local');
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const layout = await page.evaluate(() => {
    const viewportWidth = document.documentElement.clientWidth;
    const offenders = Array.from(document.querySelectorAll<HTMLElement>('body *'))
      .map((element) => {
        const bounds = element.getBoundingClientRect();
        return {
          element: `${element.tagName.toLowerCase()}.${element.className}`,
          parent: `${element.parentElement?.tagName.toLowerCase()}.${element.parentElement?.className}`,
          left: Math.round(bounds.left),
          right: Math.round(bounds.right),
          width: Math.round(bounds.width),
          clientWidth: element.clientWidth,
          scrollWidth: element.scrollWidth,
        };
      })
      .filter((bounds) => bounds.left < -1 || bounds.right > viewportWidth + 1)
      .sort((left, right) => right.right - left.right)
      .slice(0, 12);

    return {
      overflow: document.documentElement.scrollWidth - viewportWidth,
      offenders,
    };
  });

  expect(layout.overflow, JSON.stringify(layout.offenders)).toBeLessThanOrEqual(1);
}

test('admin reviews a KYB request with an authenticated document download', async ({
  page,
}, testInfo) => {
  const requests = [pendingRequest(), approvedRequest()];
  let reviewPayload: Record<string, unknown> | null = null;

  await page.route('**/api/v1/verifications?**', (route) =>
    route.fulfill({ json: apiData(pageData(requests)) }),
  );
  await page.route(`**/api/v1/verifications/${VERIFICATION_ID}/document`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/pdf',
      headers: {
        'Content-Disposition': 'attachment; filename="legal-seller-kargo.pdf"',
      },
      body: Buffer.from('%PDF-1.4 seller legal document'),
    }),
  );
  await page.route(`**/api/v1/verifications/${VERIFICATION_ID}/review`, async (route) => {
    reviewPayload = route.request().postDataJSON() as Record<string, unknown>;
    const reviewed = {
      ...pendingRequest(),
      status: 'REJECTED',
      reviewNote: reviewPayload['reviewNote'],
      reviewerId: '30000000-0000-4000-8000-000000000001',
      reviewedAt: '2026-07-28T03:00:00.000Z',
      updatedAt: '2026-07-28T03:00:00.000Z',
      user: {
        ...pendingRequest().user,
        verificationStatus: 'REJECTED',
      },
      reviewer: {
        id: '30000000-0000-4000-8000-000000000001',
        name: 'Admin Demo 1',
        email: 'admin1@imaniprima.local',
      },
    };
    const index = requests.findIndex((request) => request.id === VERIFICATION_ID);
    requests.splice(index, 1, reviewed);
    await route.fulfill({ json: apiData(reviewed) });
  });

  await loginAsAdmin(page);
  await page.goto('/admin/verifications');

  await expect(page.getByRole('heading', { name: 'Review verifikasi' })).toBeVisible();
  if (testInfo.project.name === 'mobile-chrome') {
    await page.getByRole('button', { name: /Seller Kargo Nusantara KYB Seller/ }).click();
  }
  await expect(page.getByRole('heading', { name: 'Seller Kargo Nusantara' })).toBeVisible();
  await expect(page.getByText('KYB Seller', { exact: true })).toBeVisible();
  await expect(page.getByText('4/4 siap', { exact: true })).toBeVisible();
  await expect(page.getByText('Seluruh kontrol awal sudah tersedia')).toBeVisible();
  await expect(page.getByText('legal-seller-kargo.pdf')).toBeVisible();
  await expect(page.getByText('NIB-99887766')).toBeVisible();
  await expect(page.getByText('Aktif', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.getByRole('button', { name: 'Pratinjau dokumen' }).click();
  const previewDialog = page.getByRole('dialog', { name: 'legal-seller-kargo.pdf' });
  await expect(previewDialog).toBeVisible();
  await expect(previewDialog.locator('iframe')).toHaveCount(0);
  const pdfDownload = page.waitForEvent('download');
  await previewDialog.getByRole('link', { name: 'Unduh legal-seller-kargo.pdf' }).click();
  expect((await pdfDownload).suggestedFilename()).toBe('legal-seller-kargo.pdf');
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('admin-verification-document-preview.png'),
  });
  await page.getByRole('button', { name: 'Tutup pratinjau dokumen' }).click();
  await expect(previewDialog).toBeHidden();

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Unduh dokumen' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('legal-seller-kargo.pdf');

  await page.getByRole('button', { name: 'Tolak', exact: true }).click();
  await expect(page.getByText(/Tuliskan alasan penolakan/)).toBeVisible();

  await page
    .getByLabel('Catatan untuk pemohon')
    .fill('Nomor pada dokumen legal tidak terbaca. Unggah hasil pindai yang lebih jelas.');
  await page.getByRole('button', { name: 'Tolak', exact: true }).click();
  await expect(page.getByText('Tolak pengajuan ini?')).toBeVisible();

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('admin-verification-confirmation.png'),
    fullPage: true,
  });

  await page.getByRole('button', { name: 'Konfirmasi tolak' }).click();
  await expect(
    page.getByText('Verifikasi Seller Kargo Nusantara telah ditolak dengan catatan perbaikan.'),
  ).toBeVisible();
  expect(reviewPayload).toEqual({
    decision: 'REJECT',
    reviewNote: 'Nomor pada dokumen legal tidak terbaca. Unggah hasil pindai yang lebih jelas.',
  });

  await page.getByRole('tab', { name: /Ditolak/ }).click();
  if (testInfo.project.name === 'mobile-chrome') {
    await page.getByRole('button', { name: /Seller Kargo Nusantara KYB Seller/ }).click();
  }
  await expect(page.getByRole('heading', { name: 'Seller Kargo Nusantara' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Hasil review' })).toBeVisible();
  await expect(
    page.getByText('Nomor pada dokumen legal tidak terbaca. Unggah hasil pindai yang lebih jelas.'),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('admin-verification-reviewed.png'),
    fullPage: true,
  });
});
