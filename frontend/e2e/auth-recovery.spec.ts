import { expect, Page, test } from '@playwright/test';

const RESET_TOKEN = 'reset-token-'.padEnd(64, 'r');
const EMAIL_TOKEN = 'email-token-'.padEnd(64, 'e');
const PASSWORD = 'ImaniPrima@2026';

function apiData<T>(data: T) {
  return { success: true, message: 'OK', data };
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/auth');
  await page.evaluate(() => localStorage.clear());
});

test('user requests a development reset link and creates a new password', async ({
  page,
}, testInfo) => {
  let forgotRequests = 0;
  let resetRequests = 0;

  await page.route('**/api/v1/auth/password/forgot', async (route) => {
    forgotRequests += 1;
    expect(route.request().postDataJSON()).toEqual({
      email: 'buyer.auth@imaniprima.local',
    });
    await route.fulfill({
      json: apiData({
        sent: true,
        expiresAt: '2026-07-29T09:00:00.000Z',
        devPreview: {
          token: RESET_TOKEN,
          expiresAt: '2026-07-29T09:00:00.000Z',
        },
      }),
    });
  });
  await page.route('**/api/v1/auth/password/reset', async (route) => {
    resetRequests += 1;
    expect(route.request().postDataJSON()).toEqual({
      token: RESET_TOKEN,
      password: 'PasswordBaru2026!',
    });
    await route.fulfill({
      json: apiData({ reset: true }),
    });
  });

  await page.getByRole('link', { name: 'Lupa password?' }).click();
  await expect(page).toHaveURL(/\/auth\/forgot-password$/);
  await expect(page.getByRole('img', { name: 'PT Imani Prima' })).toBeVisible();
  await expect(
    page.getByRole('img', { name: 'Operasional layanan logistik di Imani Marketplace' }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('forgot-password.png'),
    fullPage: true,
  });
  await page.getByLabel('Email akun', { exact: true }).fill('buyer.auth@imaniprima.local');
  await page.getByRole('button', { name: 'Kirim tautan reset' }).click();

  await expect(
    page.getByText('Jika email terdaftar, tautan reset password telah dikirim.'),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Buka tautan uji' }).click();
  await expect(page).toHaveURL(new RegExp(`/auth/reset-password\\?token=${RESET_TOKEN}$`));

  await page.getByLabel('Password baru', { exact: true }).fill('PasswordBaru2026!');
  await page.getByLabel('Konfirmasi password', { exact: true }).fill('PasswordBaru2026!');
  await page.getByRole('button', { name: 'Tampilkan password baru' }).click();
  await expect(page.getByLabel('Password baru', { exact: true })).toHaveAttribute('type', 'text');
  await expect(page.getByLabel('Konfirmasi password', { exact: true })).toHaveAttribute(
    'type',
    'password',
  );
  await page.screenshot({ path: testInfo.outputPath('reset-password.png'), fullPage: true });
  await page.getByRole('button', { name: 'Perbarui password' }).click();

  await expect(page.getByText('Password berhasil diperbarui.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Masuk dengan password baru' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(forgotRequests).toBe(1);
  expect(resetRequests).toBe(1);
});

test('user requests and confirms an email verification link', async ({ page }, testInfo) => {
  let requestCount = 0;
  let confirmationCount = 0;

  await page.route('**/api/v1/auth/email-verification/request', async (route) => {
    requestCount += 1;
    expect(route.request().postDataJSON()).toEqual({
      email: 'seller.auth@imaniprima.local',
    });
    await route.fulfill({
      json: apiData({
        sent: true,
        expiresAt: '2026-07-29T09:00:00.000Z',
        devPreview: {
          token: EMAIL_TOKEN,
          expiresAt: '2026-07-29T09:00:00.000Z',
        },
      }),
    });
  });
  await page.route('**/api/v1/auth/email-verification/confirm', async (route) => {
    confirmationCount += 1;
    expect(route.request().postDataJSON()).toEqual({ token: EMAIL_TOKEN });
    await route.fulfill({
      json: apiData({
        verified: true,
        user: {
          id: 'seller-auth-1',
          name: 'Seller Auth',
          email: 'seller.auth@imaniprima.local',
          emailVerifiedAt: '2026-07-29T07:00:00.000Z',
          verificationStatus: 'UNVERIFIED',
          status: 'ACTIVE',
          roles: ['VENDOR'],
        },
      }),
    });
  });

  await page.goto('/auth/verify-email');
  await expect(page.getByRole('heading', { name: 'Amankan email akun' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('email-verification.png'), fullPage: true });
  await page.getByLabel('Email akun', { exact: true }).fill('seller.auth@imaniprima.local');
  await page.getByRole('button', { name: 'Kirim tautan verifikasi' }).click();
  await page.getByRole('link', { name: 'Buka tautan uji' }).click();

  await expect(page).toHaveURL(new RegExp(`/auth/verify-email\\?token=${EMAIL_TOKEN}$`));
  await expect(page.getByRole('button', { name: 'Verifikasi email' })).toBeVisible();
  await page.getByRole('button', { name: 'Verifikasi email' }).click();

  await expect(page.getByText('Email berhasil diverifikasi.')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(requestCount).toBe(1);
  expect(confirmationCount).toBe(1);
});

test('seller opens email verification inside the seller workspace', async ({ page }, testInfo) => {
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill('vendor1@imaniprima.local');
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/assets$/);

  await page.goto('/account/email-verification');

  await expect(page.getByRole('heading', { name: 'Amankan email akun' })).toBeVisible();
  await expect(page.getByLabel('Email akun', { exact: true })).toHaveValue(
    'vendor1@imaniprima.local',
  );
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('seller-email-verification.png'),
    fullPage: true,
  });
});
