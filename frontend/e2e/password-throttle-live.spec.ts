import { randomBytes, randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test('login rejects a disposable account after five password failures', async ({
  page,
  request,
  baseURL,
}, testInfo) => {
  const target = new URL(baseURL!);
  expect(target.hostname).toBe('127.0.0.1');
  expect(target.port).toBe('4402');
  const api = `${target.origin}/api/v1`;
  const email = `qa-password-throttle-${randomUUID()}@example.test`;
  const password = randomBytes(24).toString('base64url') + '1!';
  const registration = await request.post(`${api}/auth/register`, {
    data: { name: `QA Password Throttle ${testInfo.project.name}`, email, password, role: 'BUYER' },
  });
  expect(registration.status()).toBe(201);
  const userId = (await registration.json()).data.user.id;
  try {
    await page.goto('/auth');
    await page.locator('#login-email').fill(email);
    await page.locator('#login-password').fill('incorrect disposable password');
    for (let attempt = 0; attempt < 5; attempt++) {
      const response = page.waitForResponse(
        (response) =>
          response.url() === `${api}/auth/login` && response.request().method() === 'POST',
      );
      await page.getByRole('button', { name: 'Masuk', exact: true }).click();
      expect((await response).status()).toBe(401);
      await expect(
        page.getByText(
          'Tidak dapat masuk. Periksa email, password, dan kode autentikasi, atau coba lagi nanti.',
          { exact: true },
        ),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Masuk', exact: true })).toBeEnabled();
    }
    await page.locator('#login-password').fill(password);
    const blocked = page.waitForResponse(
      (response) =>
        response.url() === `${api}/auth/login` && response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Masuk', exact: true }).click();
    expect((await blocked).status()).toBe(401);
    await expect(page).toHaveURL(/\/auth$/);
    expect(await page.evaluate(() => localStorage.getItem('auction_access_token'))).toBeNull();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `test-results/uat/password-throttle-${testInfo.project.name}.png`,
      fullPage: true,
      mask: [page.locator('#login-email'), page.locator('#login-password')],
    });
  } finally {
    // Only this newly created fixture is deactivated; shared demo accounts are never brute-forced.
    const admin = await request.post(`${api}/auth/login`, {
      data: { email: 'admin2@imaniprima.local', password: 'ImaniPrima@2026' },
    });
    expect(admin.ok()).toBe(true);
    const data = (await admin.json()).data;
    expect(data.tokens).toBeDefined();
    const deleted = await request.patch(`${api}/users/${userId}/status`, {
      headers: { Authorization: `Bearer ${data.tokens.accessToken}` },
      data: { status: 'DELETED' },
    });
    expect(deleted.ok()).toBe(true);
    expect(
      (
        await request.post(`${api}/auth/logout`, {
          data: { refreshToken: data.tokens.refreshToken },
        })
      ).ok(),
    ).toBe(true);
  }
});
