import { expect, test, Response } from '@playwright/test';

// Auth response bodies contain access credentials; do not retain automated traces.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test('HttpOnly sessions survive reload, rotate safely and logout across tabs', async ({
  page,
  context,
  baseURL,
}, info) => {
  const origin = new URL(baseURL!).origin;
  expect(origin).toBe('http://127.0.0.1:4402');
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/auth');
  await page.locator('#login-email').fill('buyer2@imaniprima.local');
  await page.locator('#login-password').fill('ImaniPrima@2026');
  const loginResponse = page.waitForResponse('**/api/v1/auth/login');
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  const login = (await (await loginResponse).json()).data;
  expect(login.tokens.refreshToken).toBeUndefined();
  await expect(page).toHaveURL(/\/rentals$/);
  const cookie = (await context.cookies()).find((item) => item.name === 'auction_refresh_session')!;
  expect(cookie.httpOnly).toBe(true);
  expect(cookie.sameSite).toBe('Strict');
  expect(cookie.path).toBe('/');
  expect(await page.evaluate(() => document.cookie.includes('auction_refresh_session'))).toBe(
    false,
  );
  expect(
    await page.evaluate(() => [
      localStorage.getItem('auction_access_token'),
      localStorage.getItem('auction_refresh_token'),
    ]),
  ).toEqual([null, null]);
  await page.reload();
  await expect(page).toHaveURL(/\/rentals$/);
  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
  expect((await context.cookies()).find((item) => item.name === cookie.name)!.value).toBe(
    cookie.value,
  );
  const sibling = await context.newPage();
  await sibling.goto('/rentals');
  await expect(sibling.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
  const recoveries: string[] = [];
  const trackRecovery = (response: Response) => {
    if (/\/auth\/(refresh|session)$/.test(response.url()) && response.status() === 200)
      recoveries.push(new URL(response.url()).pathname);
  };
  page.on('response', trackRecovery);
  sibling.on('response', trackRecovery);
  // Invalidate the page's access session externally, then require Angular to recover via cookie rotation.
  const rotated = await page.request.post(`${origin}/api/v1/auth/refresh`, {
    headers: { Origin: origin, 'X-Session-Transport': 'cookie' },
    data: {},
  });
  expect(rotated.status()).toBe(200);
  const recovered = page.waitForResponse(
    (response) => response.url().includes('/orders/me/workspace') && response.status() === 200,
  );
  await page.getByRole('link', { name: 'Pesanan', exact: true }).click();
  expect((await recovered).status()).toBe(200);
  // Either tab may recover first; the other restores from the already rotated shared cookie.
  await expect.poll(() => recoveries.length).toBeGreaterThan(0);
  await expect(page.getByRole('heading', { name: 'Pesanan saya', exact: true })).toBeVisible();
  await expect(sibling.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('cookie-session-orders.png'), fullPage: true });
  await page.getByRole('button', { name: 'Keluar', exact: true }).click();
  await expect(page).toHaveURL(/\/auth$/);
  await expect(sibling).toHaveURL(/\/auth$/);
  expect((await context.cookies()).some((item) => item.name === cookie.name)).toBe(false);
  await page.reload();
  await expect(page.locator('#login-email')).toBeVisible();
  expect(errors).toEqual([]);
  await sibling.close();
});

test('Seller and Admin retain their own mobile workspace after reload', async ({ page }, info) => {
  test.skip(!info.project.name.includes('mobile'), 'This additional role check targets mobile.');
  for (const account of [
    { email: 'vendor2@imaniprima.local', role: 'VENDOR', home: /\/assets$/ },
    { email: 'admin2@imaniprima.local', role: 'ADMIN', home: /\/admin$/ },
  ]) {
    await page.goto('/auth');
    await page.locator('#login-email').fill(account.email);
    await page.locator('#login-password').fill('ImaniPrima@2026');
    await page.getByRole('button', { name: 'Masuk', exact: true }).click();
    await expect(page).toHaveURL(account.home);
    const restored = page.waitForResponse('**/api/v1/auth/session');
    await page.reload();
    const response = await restored;
    expect(response.status()).toBe(200);
    expect((await response.json()).data.user.roles).toEqual([account.role]);
    await expect(page).toHaveURL(account.home);
    expect(
      await page.evaluate(() => [
        localStorage.getItem('auction_access_token'),
        localStorage.getItem('auction_refresh_token'),
      ]),
    ).toEqual([null, null]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: info.outputPath(`cookie-session-${account.role.toLowerCase()}.png`),
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Keluar', exact: true }).click();
    await expect(page).toHaveURL(/\/auth$/);
  }
});
