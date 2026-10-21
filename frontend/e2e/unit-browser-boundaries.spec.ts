import { expect, test } from '@playwright/test';

test('wallet visibility follows the real stylesheet on load failure and recovery', async ({
  page,
}, testInfo) => {
  let walletUnavailable = true;
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const user = {
    id: 'fixture-wallet-buyer',
    name: 'Buyer Wallet Fixture',
    email: 'wallet-buyer@example.test',
    roles: ['BUYER'],
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
  };
  const wallet = { id: 'fixture-wallet', userId: user.id, balance: 750000, currency: 'IDR' };
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    if (path === '/wallet/me' && walletUnavailable) {
      await route.fulfill({ status: 503, json: { success: false, message: 'Wallet unavailable' } });
      return;
    }
    let data: unknown;
    if (path === '/auth/session') {
      data = { user, tokens: { accessToken: 'nonsecret-wallet-fixture', tokenType: 'Bearer' } };
    } else if (path === '/chat/unread-count') {
      data = { unread: 0 };
    } else if (path === '/wallet/me') {
      data = wallet;
    } else if (path === '/health') {
      data = { status: 'ok' };
    } else if (path === '/users/me') {
      data = user;
    } else if (
      [
        '/orders/me',
        '/rentals/me',
        '/payments/me',
        '/wallet/transactions',
        '/notifications/me',
      ].includes(path)
    ) {
      data = { items: [], meta: { page: 1, limit: 100, total: 0, totalPages: 0 } };
    } else {
      throw new Error(`Unexpected request in wallet fixture: ${path}`);
    }
    await route.fulfill({ json: { success: true, message: 'Fixture', data } });
  });
  await page.routeWebSocket(/\/socket\.io\//, (socket) => {
    socket.onMessage((message) => {
      if (typeof message === 'string' && message.startsWith('40')) {
        socket.send('40{"sid":"fixture-wallet-session"}');
      }
    });
    socket.send(
      '0{"sid":"fixture-wallet-engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}',
    );
  });
  await page.goto('/finance');
  const overview = page.locator('.wallet-overview');
  await expect(page.getByText('Data wallet belum dapat dimuat', { exact: true })).toBeVisible();
  await expect(page.locator('.finance-page')).toHaveClass(/load-failed/);
  await expect(overview).toBeHidden();
  expect(await overview.evaluate((element) => getComputedStyle(element).display)).toBe('none');
  await page.screenshot({ path: testInfo.outputPath('wallet-failure.png'), fullPage: true });

  walletUnavailable = false;
  await page.locator('.finance-recovery button').click();
  await expect(page.locator('.finance-page')).not.toHaveClass(/load-failed/);
  await expect(overview).toBeVisible();
  await expect(page.locator('.balance-card')).toContainText(/750[,.]000/);
  await page.screenshot({ path: testInfo.outputPath('wallet-recovered.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
