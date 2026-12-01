import { expect, test } from '@playwright/test';
import { emptyCatalog } from './helpers/catalog-fixture';

for (const role of ['BUYER', 'VENDOR', 'ADMIN']) {
  test(`${role}: reaches all 61 notifications, filters old unread items and marks them read`, async ({
    page,
  }, info) => {
    const user = {
      id: `qa-${role}`,
      name: `QA ${role}`,
      email: `${role}@example.test`,
      roles: [role],
      status: 'ACTIVE',
      verificationStatus: 'VERIFIED',
    };
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const notifications = Array.from({ length: 61 }, (_, i) => ({
      id: `notification-${i}`,
      userId: user.id,
      type: 'PAYMENT_SUCCEEDED',
      title: `Pembaruan QA ${i}`,
      message: 'Fixture pengujian pagination.',
      createdAt: new Date(Date.UTC(2026, 9, 19, 2) - i * 1000).toISOString(),
      readAt: i < 50 ? '2026-10-19T03:00:00Z' : (null as string | null),
    }));
    await page.routeWebSocket(/\/socket\.io\//, (ws) => ws.close());
    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname.replace('/api/v1', '');
      let data: unknown;
      if (path === '/auth/session')
        data = {
          user,
          tokens: { accessToken: 'nonsecret-pagination-fixture', tokenType: 'Bearer' },
        };
      else if (path === '/users/me') data = user;
      else if (path === '/health') data = { status: 'ok' };
      else if (path === '/wallet/me')
        data = { id: 'wallet', userId: user.id, currency: 'IDR', balance: 100000 };
      else if (path === '/chat/unread-count') data = { unread: 0 };
      else if (path === '/notifications/me') {
        const page = Number(url.searchParams.get('page') || 1);
        const limit = Number(url.searchParams.get('limit') || 20);
        const read = url.searchParams.get('read');
        const filtered = notifications.filter((item) =>
          read === 'UNREAD' ? !item.readAt : read === 'READ' ? !!item.readAt : true,
        );
        const unread = notifications.filter((item) => !item.readAt).length;
        data = {
          items: filtered.slice((page - 1) * limit, page * limit),
          counts: { all: 61, unread, read: 61 - unread },
          meta: {
            page,
            limit,
            total: filtered.length,
            totalPages: Math.ceil(filtered.length / limit),
          },
        };
      } else if (path === '/notifications/read-all') {
        expect(route.request().method()).toBe('PATCH');
        const updatedCount = notifications.filter((item) => !item.readAt).length;
        notifications.forEach((item) => (item.readAt ||= '2026-10-19T04:00:00Z'));
        data = { updatedCount, readAt: '2026-10-19T04:00:00Z' };
      } else if (path === '/categories' || path === '/public/categories')
        data = { items: [], meta: { page: 1, limit: 50, total: 0, totalPages: 0 } };
      else if (path === '/rentals/catalog' || path === '/public/catalog') data = emptyCatalog();
      else {
        throw new Error(`Unexpected notification fixture request ${path}`);
      }
      await route.fulfill({ json: { success: true, message: 'Fixture', data } });
    });
    await page.goto('/notifications');
    await expect(page.locator('.inbox-tabs button', { hasText: 'Belum dibaca' })).toContainText(
      '11',
    );
    await expect(page.locator('article.notification-item')).toHaveCount(20);
    await expect(page.locator('article.notification-item.unread')).toHaveCount(0);
    const next = page.getByRole('button', { name: 'Halaman notifikasi berikutnya', exact: true });
    const ids: string[] = await page.locator('.notification-title strong').allTextContents();
    for (let p = 2; p <= 4; p++) {
      await next.click();
      await expect(
        page.getByRole('navigation', { name: 'Halaman notifikasi', exact: true }),
      ).toContainText(`${p} / 4`);
      await expect(page.locator('article.notification-item')).toHaveCount(p === 4 ? 1 : 20);
      ids.push(...(await page.locator('.notification-title strong').allTextContents()));
    }
    expect(new Set(ids).size).toBe(61);
    await expect(next).toBeDisabled();
    await page.getByRole('button', { name: 'Belum dibaca', exact: false }).click();
    await expect(page.locator('article.notification-item')).toHaveCount(11);
    await expect(page.locator('article.notification-item.unread')).toHaveCount(11);
    await expect(page.getByText('Pembaruan QA 60', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Tandai semua dibaca', exact: true }).click();
    await expect(page.locator('.inbox-tabs button', { hasText: 'Belum dibaca' })).toContainText(
      '0',
    );
    await expect(page.locator('article.notification-item')).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Tandai semua dibaca', exact: true }),
    ).toBeDisabled();
    await page.getByRole('button', { name: 'Sudah dibaca', exact: false }).click();
    await expect(page.locator('article.notification-item')).toHaveCount(20);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath('notification-pagination.png'), fullPage: true });
    expect(errors).toEqual([]);
  });
}
