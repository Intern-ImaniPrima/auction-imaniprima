import { expect, Page, test } from '@playwright/test';

const PASSWORD = 'ImaniPrima@2026';

function pageResult(items: unknown[]) {
  return {
    success: true,
    message: 'OK',
    data: {
      items,
      meta: { page: 1, limit: 50, total: items.length, totalPages: items.length ? 1 : 0 },
    },
  };
}

function emptyOpportunityResult() {
  return {
    success: true,
    message: 'OK',
    data: {
      items: [],
      meta: { page: 1, limit: 6, total: 0, totalPages: 0 },
      facets: { all: 0, matched: 0, urgent: 0 },
    },
  };
}

function emptyOrderWorkspaceResult() {
  return {
    success: true,
    message: 'OK',
    data: {
      items: [],
      meta: { page: 1, limit: 6, total: 0, totalPages: 0 },
      facets: { all: 0, actionRequired: 0, inProgress: 0, completed: 0, cancelled: 0 },
    },
  };
}

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

async function loginAsSeller(page: Page): Promise<void> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill('vendor1@imaniprima.local');
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/assets$/);
}

async function capture(page: Page, path: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(150);
  await page.screenshot({ path, fullPage: true });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test('seller listing workspace communicates loading, empty, and recovery states', async ({
  page,
}, testInfo) => {
  const firstResponse = deferred();
  let requestCount = 0;

  await page.route('**/api/v1/assets/me**', async (route) => {
    requestCount += 1;
    if (requestCount === 1) {
      await firstResponse.promise;
      await route.fulfill({ json: pageResult([]) });
      return;
    }
    await route.fulfill({
      status: 503,
      json: { success: false, message: 'Layanan listing sedang tidak tersedia.' },
    });
  });

  await loginAsSeller(page);
  await expect(page.getByLabel('Memuat listing')).toBeVisible();
  await capture(page, testInfo.outputPath('seller-listings-loading.png'));

  firstResponse.release();
  await expect(page.getByRole('heading', { name: 'Belum ada listing' })).toBeVisible();
  await expect(
    page.locator('.empty-state').getByRole('button', { name: 'Tambah listing' }),
  ).toBeVisible();
  await capture(page, testInfo.outputPath('seller-listings-empty.png'));

  // The page has no refresh button; a reload repeats the request, which now fails.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Listing belum dapat dimuat' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Coba lagi' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-listings-error.png'));
});

test('seller request workspace communicates loading, empty, and recovery states', async ({
  page,
}, testInfo) => {
  await loginAsSeller(page);

  const firstResponse = deferred();
  let requestCount = 0;
  await page.route('**/api/v1/auctions/opportunities?*', async (route) => {
    requestCount += 1;
    if (requestCount === 1) {
      await firstResponse.promise;
      await route.fulfill({ json: emptyOpportunityResult() });
      return;
    }
    await route.fulfill({
      status: 503,
      json: { success: false, message: 'Peluang buyer sedang tidak tersedia.' },
    });
  });
  await page.route('**/api/v1/bids/me**', (route) => route.fulfill({ json: pageResult([]) }));
  await page.route('**/api/v1/assets/me**', (route) => route.fulfill({ json: pageResult([]) }));

  await page.goto('/seller/requests');
  await expect(page.getByLabel('Memuat peluang layanan')).toBeVisible();
  await capture(page, testInfo.outputPath('seller-requests-loading.png'));

  firstResponse.release();
  await expect(page.getByRole('heading', { name: 'Belum ada kebutuhan terbuka' })).toBeVisible();
  await capture(page, testInfo.outputPath('seller-requests-empty.png'));

  // The page has no refresh button; a reload repeats the request, which now fails.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Peluang belum dapat dimuat' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Coba lagi' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-requests-error.png'));
});

test('seller order workspace communicates loading, empty, and recovery states', async ({
  page,
}, testInfo) => {
  await loginAsSeller(page);

  const firstResponse = deferred();
  let requestCount = 0;
  await page.route('**/api/v1/orders/me/workspace?*', async (route) => {
    requestCount += 1;
    if (requestCount === 1) {
      await firstResponse.promise;
      await route.fulfill({ json: emptyOrderWorkspaceResult() });
      return;
    }
    await route.fulfill({
      status: 503,
      json: { success: false, message: 'Data pesanan sedang tidak tersedia.' },
    });
  });
  await page.goto('/orders');
  await expect(page.getByLabel('Memuat pesanan')).toBeVisible();
  await capture(page, testInfo.outputPath('seller-orders-loading.png'));

  firstResponse.release();
  await expect(page.getByRole('heading', { name: 'Belum ada pesanan' })).toBeVisible();
  await capture(page, testInfo.outputPath('seller-orders-empty.png'));

  // The page has no refresh button; a reload repeats the request, which now fails.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Pesanan belum dapat dimuat' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Coba lagi' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-orders-error.png'));
});
