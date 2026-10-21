import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

for (const account of [
  {
    name: 'buyer1',
    pages: [
      '/rentals',
      '/buyer/requests',
      '/buyer/requests/new',
      '/orders',
      '/finance',
      '/notifications',
      '/chat',
      '/account/security',
      '/verifications',
      '/auctions',
    ],
  },
  {
    name: 'vendor1',
    pages: [
      '/assets',
      '/seller/requests',
      '/orders',
      '/notifications',
      '/chat',
      '/account/security',
      '/verifications',
      '/auctions',
    ],
  },
  {
    name: 'admin1',
    pages: [
      '/admin',
      '/admin/configuration',
      '/admin/listings',
      '/admin/verifications',
      '/notifications',
      '/account/security',
    ],
  },
]) {
  test(`${account.name}: exploratory read-only route sweep`, async ({ page, baseURL }, info) => {
    test.setTimeout(120000);
    expect(new URL(baseURL!).origin).toBe('http://127.0.0.1:4300');
    const errors: string[] = [];
    const failedResponses: { path: string; status: number }[] = [];
    const blockedWrites: string[] = [];
    const observations = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() !== 'GET' && !path.includes('/auth/')) {
        blockedWrites.push(`${request.method()} ${path}`);
        return route.abort('blockedbyclient');
      }
      return route.continue();
    });
    await page.goto('/auth');
    await page.getByLabel('Email', { exact: true }).fill(`${account.name}@imaniprima.local`);
    await page.getByLabel('Password', { exact: true }).fill('ImaniPrima@2026');
    const loginResponse = page.waitForResponse('**/api/v1/auth/login');
    await page.getByRole('button', { name: 'Masuk', exact: true }).click();
    const response = await loginResponse;
    expect(response.ok(), `Login HTTP ${response.status()}`).toBe(true);
    const userId = (await response.json()).data.user.id;
    await expect(page).not.toHaveURL(/\/auth$/);
    await page.waitForLoadState('networkidle');
    page.on('response', (response) => {
      if (response.url().includes('/api/v1/') && response.status() >= 400)
        failedResponses.push({ path: new URL(response.url()).pathname, status: response.status() });
    });
    for (const [index, path] of [
      ...account.pages,
      ...(account.name.startsWith('admin') ? [] : [`/members/${userId}`]),
    ].entries()) {
      const beforeErrors = errors.length;
      const beforeFailures = failedResponses.length;
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const headings = await page.locator('h1').allTextContents();
      const alerts = await page.getByRole('alert').allTextContents();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      const legacyForm = await page
        .getByRole('heading', { name: 'Forward & Reverse Auctions', exact: true })
        .count();
      const filename = `${String(index + 1).padStart(2, '0')}-${path.replace(/\W+/g, '-').replace(/^-|-$/g, '')}.png`;
      if (path === '/auctions') {
        expect(legacyForm, 'Legacy forward-auction UI must not be reachable').toBe(0);
        await expect(page).toHaveURL(
          account.name === 'vendor1' ? /\/seller\/requests$/ : /\/buyer\/requests$/,
        );
      }
      await page.screenshot({ path: info.outputPath(filename), fullPage: true });
      observations.push({
        path,
        actualPath: new URL(page.url()).pathname,
        headings,
        alerts,
        overflow,
        legacyFormVisible: Boolean(legacyForm),
        errors: errors.slice(beforeErrors),
        failedResponses: failedResponses.slice(beforeFailures),
        screenshot: filename,
      });
    }
    await writeFile(
      info.outputPath('observations.json'),
      JSON.stringify(
        { account: account.name, viewport: info.project.name, observations, blockedWrites },
        null,
        2,
      ),
    );
    expect(blockedWrites, 'No transaction/settings writes are permitted in this audit').toEqual([]);
    expect(errors, 'Unexpected Angular runtime errors').toEqual([]);
    expect(failedResponses, 'Unexpected failed API requests').toEqual([]);
    expect(
      observations.filter((item) => item.overflow),
      'Horizontal page overflow',
    ).toEqual([]);
  });
}

test.describe('Cross-timezone and navigation acceptance', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });
  test('Buyer deep link and WIB labels retain their actual meaning', async ({ page }, info) => {
    await page.route('**/api/v1/**', (route) => {
      const request = route.request();
      return request.method() === 'GET' || new URL(request.url()).pathname.includes('/auth/')
        ? route.continue()
        : route.abort('blockedbyclient');
    });
    await page.goto('/orders');
    await expect(page).toHaveURL(/\/auth/);
    const anomalies: unknown[] = [];
    if (new URL(page.url()).searchParams.get('returnUrl') !== '/orders')
      anomalies.push({
        id: 'U02',
        stage: 'session recovery',
        requestedPath: '/orders',
        actualLoginUrl: page.url(),
      });
    await page.getByLabel('Email', { exact: true }).fill('buyer1@imaniprima.local');
    await page.getByLabel('Password', { exact: true }).fill('ImaniPrima@2026');
    await page.getByRole('button', { name: 'Masuk', exact: true }).click();
    await expect(page).not.toHaveURL(/\/auth/);
    await page.waitForLoadState('networkidle');
    if (new URL(page.url()).pathname !== '/orders')
      anomalies.push({
        id: 'U02',
        requestedPath: '/orders',
        actualPathAfterLogin: new URL(page.url()).pathname,
      });
    const response = page.waitForResponse(
      (response) => response.url().includes('/orders/me/workspace') && response.ok(),
    );
    await page.goto('/orders');
    const result = (await (await response).json()).data;
    await page.waitForLoadState('networkidle');
    const schedules = await page.locator('.schedule-line').allTextContents();
    const clock = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    for (const [index, item] of result.items.entries()) {
      const entity = item.order || item.rental;
      if (!entity.bookingStartAt) continue;
      const expectedClock = clock.format(new Date(entity.bookingStartAt)).replace(':', '.');
      if (!schedules[index]?.includes(expectedClock))
        anomalies.push({
          id: 'U03',
          expectedWibStart: expectedClock,
          renderedSchedule: schedules[index]?.trim(),
        });
    }
    await page.screenshot({
      path: info.outputPath('orders-wib-check.png'),
      fullPage: true,
    });
    await writeFile(
      info.outputPath('semantic-anomalies.json'),
      JSON.stringify({ browserTimezone: 'America/Los_Angeles', anomalies }, null, 2),
    );
    expect(anomalies, 'Semantic acceptance: successful rendering is insufficient').toEqual([]);
  });
});
