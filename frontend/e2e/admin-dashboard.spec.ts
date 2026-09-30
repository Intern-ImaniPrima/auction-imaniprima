import { expect, Page, test } from '@playwright/test';

const PASSWORD = 'ImaniPrima@2026';

async function loginAsAdmin(page: Page): Promise<void> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');

  await form.getByLabel('Email').fill('admin1@imaniprima.local');
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test('admin dashboard presents the live operational queue', async ({ page }, testInfo) => {
  await loginAsAdmin(page);

  const [summaryResponse, auctionsResponse, notificationsResponse] = await Promise.all([
    page.waitForResponse((response) => response.url().includes('/admin/dashboard/summary')),
    page.waitForResponse((response) => response.url().includes('/auctions?limit=50')),
    page.waitForResponse((response) => response.url().includes('/notifications?limit=50')),
    page.goto('/dashboard'),
  ]);

  expect(summaryResponse.ok()).toBeTruthy();
  expect(auctionsResponse.ok()).toBeTruthy();
  expect(notificationsResponse.ok()).toBeTruthy();

  const accessToken = await page.evaluate(() => localStorage.getItem('auction_access_token'));
  expect(accessToken).toBeTruthy();
  const stableSummaryResponse = await page.request.get(
    'http://localhost:3200/api/v1/admin/dashboard/summary',
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  expect(stableSummaryResponse.ok()).toBeTruthy();
  const summaryBody = await stableSummaryResponse.json();
  const expectedDecisionCount =
    summaryBody.data.actionQueue.pendingVerifications +
    summaryBody.data.actionQueue.pendingAssetApprovals;

  await expect(
    page.getByRole('heading', { level: 1, name: 'Ringkasan operasional' }),
  ).toBeVisible();
  await expect(page.locator('.admin-priority-heading strong')).toHaveText(
    String(expectedDecisionCount),
  );
  const priorityLinks = page.locator('.admin-priority-links');
  await expect(priorityLinks.getByRole('link', { name: /Verifikasi akun/ })).toHaveAttribute(
    'href',
    '/admin/verifications',
  );
  await expect(priorityLinks.getByRole('link', { name: /Review listing/ })).toHaveAttribute(
    'href',
    '/admin/listings',
  );
  await expect(page.getByRole('heading', { name: 'Aktivitas lelang' })).toBeVisible();
  await expect(page.locator('.dashboard-feedback')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: testInfo.outputPath('admin-dashboard.png'), fullPage: true });
});
