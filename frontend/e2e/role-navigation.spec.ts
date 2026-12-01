import { expect, Page, test } from '@playwright/test';
import { expectSessionActions, logoutFromWorkspace } from './helpers/session-actions';

const PASSWORD = 'ImaniPrima@2026';

async function login(page: Page, email: string, homePath: RegExp): Promise<void> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill(email);
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(homePath);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

async function expectSessionCleared(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/auth$/);
  const storedSession = await page.evaluate(() => ({
    accessToken: localStorage.getItem('auction_access_token'),
    refreshToken: localStorage.getItem('auction_refresh_token'),
    mode: localStorage.getItem('auction_session_mode'),
    user: localStorage.getItem('auction_session_user'),
  }));

  expect(storedSession).toEqual({
    accessToken: null,
    refreshToken: null,
    mode: null,
    user: null,
  });
}

test('Buyer receives only Buyer navigation, account access, and a complete logout', async ({
  page,
}, testInfo) => {
  await login(page, 'buyer2@imaniprima.local', /\/peta$/);
  await expect(page.locator('.marketplace-nav')).toHaveCount(1);
  await page.goto('/beranda');

  const navigation = page.locator('.marketplace-nav');
  await expect(navigation.locator('a[href="/rentals"]')).toHaveCount(1);
  await expect(navigation.locator('a[href="/buyer/requests"]')).toHaveCount(1);
  await expect(navigation.locator('a[href="/orders"]')).toHaveCount(1);
  await expect(navigation.locator('a[href="/finance"]')).toHaveCount(1);
  await expect(page.locator('.sidebar')).toHaveCount(0);
  // Phones reach the account from the bottom tab bar instead of the header identity.
  if (testInfo.project.name.startsWith('mobile')) {
    await expect(
      page
        .getByRole('navigation', { name: 'Navigasi mobile', exact: true })
        .getByRole('button', { name: 'Akun', exact: true }),
    ).toBeVisible();
  } else {
    await expect(page.locator('a.marketplace-identity')).toBeVisible();
  }
  await expectSessionActions(page);
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('buyer-role-navigation.png') });

  await page.goto('/admin');
  await expect(page).toHaveURL(/\/access-denied/);
  await expect(page.getByRole('heading', { name: 'Halaman tidak tersedia' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Kembali ke Beranda' })).toHaveAttribute(
    'href',
    '/beranda',
  );
  await page.getByRole('link', { name: 'Kembali ke Beranda' }).click();
  await expect(page).toHaveURL(/\/beranda$/);

  await logoutFromWorkspace(page);
  await expectSessionCleared(page);
});

test('Seller receives only Seller navigation and cannot enter Buyer or Admin workspaces', async ({
  page,
}, testInfo) => {
  await login(page, 'vendor1@imaniprima.local', /\/assets$/);

  const navigation = page.locator('.nav-list');
  await expect(navigation.locator('a[href="/dashboard"]')).toHaveCount(1);
  await expect(navigation.locator('a[href="/assets"]')).toHaveCount(1);
  await expect(navigation.locator('a[href="/seller/requests"]')).toHaveCount(1);
  await expect(navigation.locator('a[href="/orders"]')).toHaveCount(1);
  await expect(navigation.locator('a[href="/rentals"]')).toHaveCount(0);
  await expect(navigation.locator('a[href="/admin"]')).toHaveCount(0);
  await expect(page.locator('.seller-shell')).toHaveCount(1);
  await expectSessionActions(page);
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('seller-role-navigation.png') });

  await page.goto('/finance');
  await expect(page).toHaveURL(/\/access-denied/);
  await expect(page.getByRole('link', { name: 'Kembali ke Ringkasan Seller' })).toHaveAttribute(
    'href',
    '/dashboard',
  );

  await logoutFromWorkspace(page);
  await expectSessionCleared(page);
});

test('Administrator receives only Administration navigation and can end the session', async ({
  page,
}, testInfo) => {
  await login(page, 'admin1@imaniprima.local', /\/admin$/);

  const navigation = page.locator('.nav-list');
  await expect(navigation.locator('a[href="/dashboard"]')).toHaveCount(1);
  await expect(navigation.locator('a[href="/admin"]')).toHaveCount(1);
  await expect(navigation.locator('a[href="/admin/configuration"]')).toHaveCount(1);
  await expect(navigation.locator('a[href="/admin/verifications"]')).toHaveCount(1);
  await expect(navigation.locator('a[href="/admin/listings"]')).toHaveCount(1);
  await expect(navigation.locator('a[href="/rentals"]')).toHaveCount(0);
  await expect(navigation.locator('a[href="/assets"]')).toHaveCount(0);
  await expect(page.locator('.seller-shell')).toHaveCount(0);
  await expectSessionActions(page);
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('admin-role-navigation.png') });

  await page.goto('/assets');
  await expect(page).toHaveURL(/\/access-denied/);
  await expect(page.getByRole('link', { name: 'Kembali ke Operasional Admin' })).toHaveAttribute(
    'href',
    '/admin',
  );

  await logoutFromWorkspace(page);
  await expectSessionCleared(page);
});
