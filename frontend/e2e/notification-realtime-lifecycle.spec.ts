import { expect, test, WebSocketRoute } from '@playwright/test';
import { logoutFromWorkspace } from './helpers/session-actions';
import { emptyCatalog } from './helpers/catalog-fixture';
import type { Notification, RoleName, User } from '../src/app/core/models';

// API and WebSocket fixtures exercise the real client without database writes or real credentials.
test.use({ trace: 'off' });
for (const role of ['BUYER', 'VENDOR', 'ADMIN'] satisfies RoleName[]) {
  test(`${role} loads realtime after restoration and disconnects on logout`, async ({ page }) => {
    let authenticated = false;
    let opened = 0;
    let closed = 0;
    let handshake = false;
    let socket: WebSocketRoute | undefined;
    let inbox: Notification[] = [];
    let unread = 3;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const user: User = {
      id: `fixture-${role.toLowerCase()}`,
      name: `Fixture ${role}`,
      email: `${role.toLowerCase()}@example.test`,
      roles: [role],
      status: 'ACTIVE',
      verificationStatus: 'VERIFIED',
    };
    const accessToken = `nonsecret-realtime-fixture-${role}`;
    await page.route('**/api/v1/**', async (route) => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
      let data: unknown;
      if (path === '/auth/session') {
        if (!authenticated) {
          await route.fulfill({ status: 401, json: { success: false, message: 'Guest fixture' } });
          return;
        }
        data = { user, tokens: { accessToken, tokenType: 'Bearer' } };
      } else if (path === '/auth/logout') {
        authenticated = false;
        data = { revoked: true };
      } else if (path === '/chat/unread-count') {
        data = { unread: 0 };
      } else if (path === '/notifications/me') {
        data = {
          items: inbox,
          counts: { all: 4, unread, read: 4 - unread },
          meta: { page: 1, limit: 50, total: unread, totalPages: 1 },
        };
      } else if (path === '/wallet/me') {
        data = { id: 'fixture-wallet', userId: user.id, balance: 100000, currency: 'IDR' };
      } else if (path === '/health' || path === '/users/me') {
        data = path === '/health' ? { status: 'ok' } : user;
      } else if (path === '/categories' || path === '/public/categories') {
        data = { items: [], meta: { page: 1, limit: 50, total: 0, totalPages: 0 } };
      } else if (path === '/rentals/catalog' || path === '/public/catalog') {
        data = emptyCatalog();
      } else {
        throw new Error(`Unexpected API call in realtime fixture: ${path}`);
      }
      await route.fulfill({ json: { success: true, message: 'Fixture', data } });
    });
    await page.routeWebSocket(/\/socket\.io\//, (ws) => {
      opened++;
      socket = ws;
      ws.onClose(() => {
        closed++;
      });
      ws.onMessage((message) => {
        if (typeof message === 'string' && message.startsWith('40')) {
          expect(JSON.parse(message.slice(2))).toEqual({ token: accessToken });
          handshake = true;
          ws.send('40{"sid":"fixture-notification-session"}');
        }
      });
      ws.send(
        `0${JSON.stringify({
          sid: 'fixture-engine-session',
          upgrades: [],
          pingInterval: 25000,
          pingTimeout: 20000,
          maxPayload: 1000000,
        })}`,
      );
    });
    await page.goto('/auth');
    await expect(page.locator('#login-email')).toBeVisible();
    expect(opened).toBe(0);

    // Simulate a server restoring a cookie-backed session, not a localStorage shortcut.
    authenticated = true;
    await page.goto('/notifications');
    await expect(page.getByRole('heading', { name: 'Pusat Notifikasi' })).toBeVisible();
    await expect.poll(() => handshake).toBe(true);
    expect(opened).toBe(1);
    // The link name carries the unread count, so match its prefix.
    const badge = page
      .locator('a[aria-label^="Notifikasi"]')
      .filter({ visible: true })
      .locator('span');
    await expect(badge).toHaveText('3');
    await expect(page.getByRole('link', { name: 'Notifikasi, 3 belum dibaca' })).toBeVisible();
    const notification: Notification = {
      id: 'fixture-notification',
      userId: user.id,
      type: 'PAYMENT_SUCCEEDED',
      title: 'Pembayaran fixture diterima',
      message: 'Pembaruan realtime dari fixture pengujian.',
      createdAt: new Date().toISOString(),
      readAt: null,
    };
    inbox = [notification];
    unread = 4;
    socket!.send(`42${JSON.stringify(['notifications:new', notification])}`);
    await expect(page.getByText(notification.title, { exact: true })).toBeVisible();
    await expect(badge).toHaveText('4');
    inbox = [{ ...notification, readAt: new Date().toISOString() }];
    unread = 3;
    socket!.send(
      `42${JSON.stringify([
        'notifications:read',
        { ...notification, readAt: new Date().toISOString() },
      ])}`,
    );
    await expect(badge).toHaveText('3');
    unread = 0;
    socket!.send(
      `42${JSON.stringify([
        'notifications:read-all',
        { readAt: new Date().toISOString(), updatedCount: 3 },
      ])}`,
    );
    await expect(badge).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await logoutFromWorkspace(page);
    await expect(page).toHaveURL(/\/auth$/);
    await expect.poll(() => closed).toBe(1);
    await expect(page.locator('#login-email')).toBeVisible();
    expect(opened).toBe(1);
    expect(errors).toEqual([]);
    expect(
      await page.evaluate(() => [
        localStorage.getItem('auction_access_token'),
        localStorage.getItem('auction_refresh_token'),
      ]),
    ).toEqual([null, null]);
  });
}
