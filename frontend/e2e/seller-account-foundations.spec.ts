import { expect, Page, test } from '@playwright/test';

const PASSWORD = 'ImaniPrima@2026';

function apiData<T>(data: T) {
  return { success: true, message: 'OK', data };
}

async function loginAsSeller(page: Page): Promise<void> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill('vendor1@imaniprima.local');
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/assets$/);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test('seller can recover verification history after a temporary API failure', async ({ page }) => {
  await loginAsSeller(page);
  let requests = 0;

  await page.route('**/api/v1/verifications/me', async (route) => {
    requests += 1;
    if (requests === 1) {
      await route.fulfill({ status: 503, json: { message: 'Service unavailable' } });
      return;
    }

    await route.fulfill({ json: apiData([]) });
  });
  await page.goto('/verifications');

  await expect(page.getByRole('heading', { name: 'Riwayat belum dapat dimuat' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Belum ada pengajuan' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Coba lagi' }).click();
  await expect(page.getByRole('heading', { name: 'Belum ada pengajuan' })).toBeVisible();
  expect(requests).toBe(2);
  await expectNoHorizontalOverflow(page);
});

test('seller can recover notifications without mistaking a failure for an empty inbox', async ({
  page,
}) => {
  await loginAsSeller(page);
  let requests = 0;

  await page.route('**/api/v1/notifications/me?*', async (route) => {
    const readFilter = new URL(route.request().url()).searchParams.get('read');
    if (readFilter !== 'ALL') {
      await route.fulfill({
        json: apiData({
          items: [],
          meta: { page: 1, limit: 1, total: 0, totalPages: 0 },
        }),
      });
      return;
    }

    requests += 1;
    if (requests === 1) {
      await route.fulfill({ status: 503, json: { message: 'Service unavailable' } });
      return;
    }

    await route.fulfill({
      json: apiData({
        items: [],
        meta: { page: 1, limit: 50, total: 0, totalPages: 0 },
      }),
    });
  });
  await page.goto('/notifications');

  await expect(page.getByRole('heading', { name: 'Notifikasi belum dapat dimuat' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tidak ada notifikasi di sini' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Coba lagi' }).click();
  await expect(page.getByRole('heading', { name: 'Tidak ada notifikasi di sini' })).toBeVisible();
  expect(requests).toBe(2);
  await expectNoHorizontalOverflow(page);
});

test('seller is redirected from Buyer and Admin routes with a clear recovery action', async ({
  page,
}, testInfo) => {
  await loginAsSeller(page);

  for (const restrictedRoute of ['/rentals', '/buyer/requests', '/finance', '/admin']) {
    await page.goto(restrictedRoute);
    await expect(page).toHaveURL(/\/access-denied/);
    await expect(page.getByRole('heading', { name: 'Halaman tidak tersedia' })).toBeVisible();
    await expect(
      page.locator('app-access-denied-page').getByText('Seller', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Kembali ke Ringkasan Seller' })).toHaveAttribute(
      'href',
      '/dashboard',
    );
  }

  await expectNoHorizontalOverflow(page);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: testInfo.outputPath('seller-access-denied.png'), fullPage: true });

  await page.getByRole('button', { name: 'Gunakan akun lain' }).click();
  await expect(page).toHaveURL(/\/auth$/);
  await expect(page.getByRole('heading', { name: 'Masuk ke akun' })).toBeVisible();
});
