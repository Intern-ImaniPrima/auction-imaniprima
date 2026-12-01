import { expect, Page, test } from '@playwright/test';

async function noOverflow(page: Page): Promise<void> {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
}

async function login(page: Page, role: 'buyer' | 'vendor' | 'admin'): Promise<void> {
  await page.goto('/auth');
  await page.locator('form.auth-form').getByLabel('Email').fill(`${role}1@imaniprima.local`);
  await page.locator('form.auth-form').getByLabel('Password').fill('ImaniPrima@2026');
  await page.locator('form.auth-form').getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(
    role === 'buyer' ? /\/peta$/ : role === 'vendor' ? /\/assets$/ : /\/admin$/,
  );
}

// Public read-model fixtures exercise recovery/layout without mutating a marketplace database.
const sample = {
  id: 'public-layout-one',
  title:
    'Kapal kargo untuk distribusi bahan kebutuhan pokok ke wilayah Kepulauan Riau selama dua bulan',
  description:
    'Pengangkutan barang antarpulau dengan kru, perlengkapan keselamatan, dan ruang muat terlindung. Jadwal dan titik bongkar disepakati sebelum pelaksanaan.',
  category: { id: 'ship', name: 'Sewa Kapal' },
  status: 'OPEN',
  startAt: '2099-01-29T01:00:00Z',
  endAt: '2099-03-30T01:00:00Z',
  biddingEndAt: '2098-12-24T10:00:00Z',
  quantity: 6,
  maxQuantity: 7,
  maxBudget: 1980000000,
  currency: 'IDR',
  area: 'Kota Dumai dan wilayah Kepulauan Riau',
  images: [{ url: '/images/curated/vessel-01.jpg', alt: 'Kapal referensi' }],
};

test('public requests keep results on failure, retry the same page and guard participation', async ({
  page,
}, info) => {
  test.setTimeout(90000);
  let failMore = true;
  let detailStatus = 200;
  const requestedPages: number[] = [];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/v1/public/auctions?*', async (route) => {
    const n = Number(new URL(route.request().url()).searchParams.get('page'));
    requestedPages.push(n);
    if (n === 2 && failMore) {
      failMore = false;
      await route.fulfill({ status: 503, json: { message: 'QA unavailable' } });
      return;
    }
    await route.fulfill({
      json: {
        data: {
          items: [
            {
              ...sample,
              id: n === 2 ? 'public-layout-two' : sample.id,
              images: n === 2 ? [] : sample.images,
            },
          ],
          meta: { page: n, limit: 12, total: 2, totalPages: 2 },
        },
      },
    });
  });
  await page.route('**/api/v1/public/auctions/public-layout-one', async (route) => {
    await route.fulfill({
      status: detailStatus,
      json: detailStatus === 200 ? { data: sample } : { message: 'QA unavailable' },
    });
  });
  await page.goto('/lelang-balik');
  await expect(page.getByRole('heading', { name: 'Kebutuhan terbuka', exact: true })).toBeVisible();
  await expect(page.locator('.request-card')).toHaveCount(1);
  await page.locator('.load-more').click();
  await expect(page.locator('.load-more-error')).toBeVisible();
  await expect(page.locator('.request-card')).toHaveCount(1);
  await page.screenshot({
    path: info.outputPath('public-pagination-recovery.png'),
    fullPage: true,
  });
  await page.locator('.load-more').click();
  await expect(page.locator('.request-card')).toHaveCount(2);
  expect(requestedPages).toEqual([1, 2, 2]);
  for (const width of [1920, 1440, 834, 393, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`public-list-${width}.png`), fullPage: true });
  }
  await page.locator('.request-card h2 a').first().click();
  await expect(page.locator('.request-detail')).toContainText('6');
  await expect(page.locator('.offer-summary')).toContainText('1.980.000.000');
  for (const width of [1440, 834, 393, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await noOverflow(page);
    const headingWidth = await page
      .locator('.heading-copy')
      .evaluate((el) => el.getBoundingClientRect().width);
    const headerWidth = await page
      .locator('.page-heading-surface')
      .evaluate((el) => el.getBoundingClientRect().width);
    if (width <= 393) expect(headingWidth).toBeGreaterThan(headerWidth - 40);
    await page.screenshot({ path: info.outputPath(`public-detail-${width}.png`), fullPage: true });
  }
  await page.getByRole('link', { name: 'Ajukan penawaran', exact: true }).click();
  await expect(page).toHaveURL(/\/auth\?returnUrl=/);
  expect(new URL(page.url()).searchParams.get('returnUrl')).toBe(
    '/seller/requests/public-layout-one/bid',
  );
  detailStatus = 500;
  await page.goto('/lelang-balik/public-layout-one');
  await expect(page.getByRole('alert')).toContainText('Detail kebutuhan belum bisa dimuat');
  detailStatus = 404;
  await page.getByRole('button', { name: 'Coba lagi', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Kebutuhan tidak tersedia');
  detailStatus = 200;
  await page.getByRole('button', { name: 'Coba lagi', exact: true }).click();
  await expect(page.locator('.request-detail')).toBeVisible();
  expect(errors).toEqual([]);
});

for (const role of ['buyer', 'vendor', 'admin'] as const) {
  test(`${role} headers and reverse navigation remain readable across desktop and mobile`, async ({
    page,
  }, info) => {
    test.setTimeout(120000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await login(page, role);
    const routes =
      role === 'buyer'
        ? [
            '/buyer/requests',
            '/buyer/requests/new',
            '/orders',
            '/finance',
            '/notifications',
            '/chat',
            '/verifications',
            '/account/security',
            '/account/email-verification',
          ]
        : role === 'vendor'
          ? [
              '/assets',
              '/seller/requests',
              '/orders',
              '/tracking',
              '/dashboard',
              '/notifications',
              '/chat',
              '/account/security',
              '/verifications',
            ]
          : [
              '/admin',
              '/admin/listings',
              '/admin/verifications',
              '/admin/configuration',
              '/dashboard',
              '/notifications',
              '/account/security',
            ];
    for (const width of [1440, 393, 320]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [index, route] of routes.entries()) {
        await page.goto(route);
        const sellerHero = role === 'vendor' && route === '/dashboard';
        const heading = page
          .locator(sellerHero ? '.seller-hero' : '.page-heading-surface')
          .filter({ has: page.locator('h1') })
          .first();
        await expect(heading, route).toBeVisible();
        await expect(heading.locator('h1')).not.toBeEmpty();
        if (!sellerHero)
          expect(await heading.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
            'rgb(255, 255, 255)',
          );
        if (route === '/buyer/requests') {
          await expect(page.locator('.page-loading')).toHaveCount(0);
          if (width <= 393) {
            const title = await heading.locator('h1').boundingBox();
            const box = await heading.boundingBox();
            expect(title!.width).toBeGreaterThan(box!.width - 40);
          }
        }
        await noOverflow(page);
        await page.screenshot({
          path: info.outputPath(`${role}-${width}-${index}-${route.replaceAll('/', '-')}.png`),
        });
      }
    }
    if (role === 'buyer') {
      await page.goto('/buyer/requests');
      await page.getByRole('link', { name: 'Jelajah kebutuhan terbuka', exact: true }).click();
      await expect(page).toHaveURL(/\/lelang-balik$/);
      await page.getByRole('link', { name: 'Kebutuhan saya', exact: true }).click();
      await expect(page).toHaveURL(/\/buyer\/requests$/);
      await page.getByRole('button', { name: 'Buat kebutuhan', exact: true }).click();
      await expect(page.locator('.creation-progress .active')).toContainText('Layanan');
      await expect(page.locator('.creation-progress b')).toHaveCount(3);
    }
    expect(errors).toEqual([]);
  });
}
