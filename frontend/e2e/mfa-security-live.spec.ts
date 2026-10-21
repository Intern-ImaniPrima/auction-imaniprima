import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { test, expect } from '@playwright/test';
import { logoutFromWorkspace } from './helpers/session-actions';
const requireBackend = createRequire(resolve(__dirname, '../../backend/package.json'));
const OTPAuth = requireBackend('otpauth');

// Enrollment and recovery responses contain secrets; never retain a trace, video or failure screenshot.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test('MFA enrollment, login and recovery work through the real UAT UI', async ({
  page,
  request,
  baseURL,
}, testInfo) => {
  const target = new URL(baseURL!);
  expect(target.hostname).toBe('127.0.0.1');
  expect(target.port).toBe('4402');
  const api = `${target.origin}/api/v1`;
  const password = randomBytes(24).toString('base64url') + '1!';
  const email = `qa-mfa-${randomUUID()}@example.test`;
  const registration = await request.post(`${api}/auth/register`, {
    data: { name: `QA MFA ${testInfo.project.name}`, email, password, role: 'BUYER' },
  });
  expect(registration.status()).toBe(201);
  const registered = (await registration.json()).data;
  try {
    await page.goto('/auth');
    await page.locator('#login-email').fill(email);
    await page.locator('#login-password').fill(password);
    await page.getByRole('button', { name: 'Masuk', exact: true }).click();
    await expect(page).toHaveURL(/\/rentals$/);
    await page.goto('/account/security');
    await expect(page.getByRole('heading', { name: 'Keamanan akun' })).toBeVisible();
    await expect(page.getByText('Belum aktif', { exact: true })).toBeVisible();
    await page.locator('#mfa-password').fill(password);
    await page.getByRole('button', { name: 'Daftarkan autentikator' }).click();
    const secret = (await page.getByTestId('mfa-secret').textContent())!.trim();
    const authenticator = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) });
    await expect(page.getByAltText('QR pendaftaran autentikator')).toBeVisible();
    expect(
      await page
        .getByAltText('QR pendaftaran autentikator')
        .evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0),
    ).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `test-results/uat/mfa-enrollment-${testInfo.project.name}.png`,
      fullPage: true,
      mask: [
        page.getByAltText('QR pendaftaran autentikator'),
        page.getByTestId('mfa-secret'),
        page.locator('#mfa-password'),
      ],
    });
    await page.locator('#mfa-confirm-code').fill(authenticator.generate());
    await page.getByRole('button', { name: 'Aktifkan autentikator' }).click();
    await expect(page.getByRole('heading', { name: 'Kode pemulihan sekali tampil' })).toBeVisible();
    const codes = await page.locator('.recovery-codes code').allTextContents();
    expect(codes.length).toBe(10);
    expect(
      await page.evaluate(() =>
        Object.values(localStorage).some((value) => value.includes('otpauth://')),
      ),
    ).toBe(false);
    expect(
      await page.evaluate(
        (values) =>
          Object.values(localStorage).some((value) => values.some((code) => value.includes(code))),
        codes,
      ),
    ).toBe(false);
    await page.getByRole('button', { name: 'Saya sudah menyimpan kode' }).click();
    await expect(page.locator('.recovery-codes')).toHaveCount(0);
    await logoutFromWorkspace(page);
    await expect(page).toHaveURL(/\/auth$/);
    await page.goto('/auth');
    await page.locator('#login-email').fill(email);
    await page.locator('#login-password').fill(password);
    await page.getByRole('button', { name: 'Masuk', exact: true }).click();
    await expect(page.locator('#login-mfa-code')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('auction_access_token'))).toBeNull();
    await page.locator('#login-mfa-code').fill(codes[0]);
    await page.getByRole('button', { name: 'Masuk', exact: true }).click();
    await expect(page).toHaveURL(/\/rentals$/);
    await page.goto('/account/security');
    await expect(page.getByText('9 kode pemulihan tersedia.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Ganti kode pemulihan' }).click();
    await page.locator('#mfa-change-password').fill(password);
    await page.locator('#mfa-change-code').fill(codes[1]);
    await page.getByRole('button', { name: 'Konfirmasi', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Kode pemulihan sekali tampil' })).toBeVisible();
    const replacement = await page.locator('.recovery-codes code').allTextContents();
    expect(replacement.length).toBe(10);
    await page.getByRole('button', { name: 'Saya sudah menyimpan kode' }).click();
    await page.getByRole('button', { name: 'Nonaktifkan autentikator', exact: true }).click();
    await page.locator('#mfa-change-password').fill(password);
    await page.locator('#mfa-change-code').fill(replacement[0]);
    await page.getByRole('button', { name: 'Konfirmasi', exact: true }).click();
    await expect(
      page.getByText('Autentikasi dua langkah dinonaktifkan.', { exact: true }),
    ).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `test-results/uat/mfa-security-${testInfo.project.name}.png`,
      fullPage: true,
    });
  } finally {
    // Deactivate only the account created above, not any shared Buyer/Seller/Admin demo account.
    const admin = await request.post(`${api}/auth/login`, {
      data: { email: 'admin2@imaniprima.local', password: 'ImaniPrima@2026' },
    });
    expect(admin.ok()).toBe(true);
    const data = (await admin.json()).data;
    expect(data.tokens).toBeDefined();
    const deleted = await request.patch(`${api}/users/${registered.user.id}/status`, {
      headers: { Authorization: `Bearer ${data.tokens.accessToken}` },
      data: { status: 'DELETED', note: 'Disposable MFA UAT fixture completed' },
    });
    expect(deleted.ok()).toBe(true);
    await request.post(`${api}/auth/logout`, { data: { refreshToken: data.tokens.refreshToken } });
  }
});
