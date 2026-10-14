import { expect, Page, test } from '@playwright/test';
import type {
  Asset,
  Auction,
  Availability,
  Bid,
  Category,
  MarketplaceConfig,
  Notification,
  RoleName,
  ServiceRequest,
} from '../src/app/core/models';

// Layout coverage uses the development demo session and listing fixtures, without backend writes.
async function enterWorkspace(
  page: Page,
  role: RoleName,
  path: string,
  requests?: ServiceRequest[],
): Promise<void> {
  await page.goto('/auth');
  const fixtures = await page.evaluate(() => {
    const app = (
      window as unknown as {
        ng: {
          getComponent(element: Element | null): {
            store: {
              assets(): Asset[];
              categories(): Category[];
              availabilities(): Availability[];
              auctions(): Auction[];
              bids(): Bid[];
              serviceRequests(): ServiceRequest[];
              marketplaceConfig(): MarketplaceConfig;
            };
          };
        };
      }
    ).ng.getComponent(document.querySelector('app-root'));
    return {
      assets: app.store.assets(),
      categories: app.store.categories(),
      slots: app.store.availabilities(),
      auctions: app.store
        .auctions()
        .filter((auction) => auction.auctionType === 'REVERSE')
        .map((auction) => ({
          ...auction,
          serviceRequest: app.store
            .serviceRequests()
            .find((request) => request.id === auction.serviceRequestId),
        })),
      bids: app.store.bids(),
      requests: app.store.serviceRequests(),
      config: app.store.marketplaceConfig(),
    };
  });
  if (requests) fixtures.requests = requests;
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/api/v1', '');
    const assetId = path.split('/')[2];
    const paginated = <T>(items: T[]) => ({
      items,
      meta: { page: 1, limit: 100, total: items.length, totalPages: 1 },
    });
    let data: unknown;
    if (path.startsWith('/assets')) {
      data = path.endsWith('/availabilities')
        ? paginated(fixtures.slots.filter((slot) => slot.assetId === assetId))
        : path === '/assets/me' || path === '/assets'
          ? paginated(
              fixtures.assets.filter(
                (asset) =>
                  !url.searchParams.has('status') ||
                  asset.status === url.searchParams.get('status'),
              ),
            )
          : fixtures.assets.find((asset) => asset.id === assetId);
    } else if (path.startsWith('/categories')) {
      data = paginated(fixtures.categories);
    } else if (path === '/service-requests/me/workspace') {
      data = {
        ...paginated(fixtures.requests),
        facets: {
          all: fixtures.requests.length,
          active: 1,
          drafts: 0,
          bidding: 1,
          selected: 0,
          completed: 0,
        },
      };
    } else if (path === '/service-requests' || path === '/service-requests/me') {
      data = paginated(fixtures.requests);
    } else if (path.startsWith('/service-requests/')) {
      data = fixtures.requests.find((request) => request.id === assetId);
    } else if (path === '/auctions/opportunities') {
      data = {
        ...paginated(fixtures.auctions.map((auction) => ({ auction, eligibleListingCount: 1 }))),
        facets: { all: fixtures.auctions.length, matched: fixtures.auctions.length, urgent: 0 },
      };
    } else if (path === '/auctions' || path === '/auctions/me') {
      data = paginated(fixtures.auctions);
    } else if (path.startsWith('/auctions/')) {
      data = fixtures.auctions.find((auction) => auction.id === assetId);
    } else if (path.startsWith('/bids')) {
      data = {
        ...paginated(fixtures.bids),
        facets: {
          all: fixtures.bids.length,
          VALID: 1,
          WINNING: 0,
          LOST: 0,
          WITHDRAWN: 0,
          INVALID: 0,
        },
      };
    } else if (path === '/marketplace-config') {
      data = fixtures.config;
    }
    if (data !== undefined) {
      await route.fulfill({ json: { success: true, data } });
    } else {
      await route.fulfill({
        status: 503,
        json: { success: false, message: 'Layout-only fixture' },
      });
    }
  });
  await page.evaluate(
    async ({ role, path }) => {
      const app = (
        window as unknown as {
          ng: {
            getComponent(element: Element | null): {
              session: { useDemo(role: RoleName): void };
              router: { navigateByUrl(path: string): Promise<boolean> };
            };
          };
        }
      ).ng.getComponent(document.querySelector('app-root'));
      app.session.useDemo(role);
      await app.router.navigateByUrl(path);
    },
    { role, path },
  );
}

async function noOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

const workspaces: { role: RoleName; home: string; routes: string[] }[] = [
  {
    role: 'BUYER',
    home: '/rentals',
    routes: [
      '/rentals/asset-001',
      '/buyer/requests',
      '/buyer/requests/new',
      '/orders',
      '/finance',
      '/verifications',
      '/notifications',
    ],
  },
  {
    role: 'VENDOR',
    home: '/assets',
    routes: [
      '/dashboard',
      '/assets/asset-001',
      '/seller/requests',
      '/orders',
      '/verifications',
      '/notifications',
    ],
  },
  {
    role: 'ADMIN',
    home: '/admin',
    routes: [
      '/dashboard',
      '/admin/listings',
      '/admin/verifications',
      '/admin/configuration',
      '/notifications',
    ],
  },
];

for (const workspace of workspaces) {
  test(`${workspace.role} layout, destinations and account menu`, async ({ page }, info) => {
    test.setTimeout(90_000);
    const mobile = info.project.name.startsWith('mobile');
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await enterWorkspace(page, workspace.role, workspace.home);
    await expect(page.locator('h1').first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`${workspace.role}-home.png`), fullPage: true });
    const nav = page.getByRole('navigation', { name: 'Navigasi mobile', exact: true });
    if (!mobile) {
      await expect(nav).toBeHidden();
      return;
    }
    await expect(nav).toBeVisible();
    const rectangle = await nav.boundingBox();
    expect(
      Math.abs(rectangle!.y + rectangle!.height - page.viewportSize()!.height),
    ).toBeLessThanOrEqual(1);
    expect((await page.locator('h1').first().boundingBox())!.y).toBeLessThan(180);
    await expect(nav.locator('a[aria-current="page"]')).toHaveCount(1);
    const menuButton = nav.getByRole('button', {
      name: workspace.role === 'ADMIN' ? 'Menu' : 'Akun',
      exact: true,
    });
    await menuButton.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await page.screenshot({ path: info.outputPath(`${workspace.role}-account.png`) });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(menuButton).toBeFocused();
    const primaryLinks = await nav
      .locator('a')
      .evaluateAll((links) => links.map((link) => link.getAttribute('href')!));
    for (const destination of primaryLinks) {
      const link = nav.locator(`a[href="${destination}"]`);
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await link.click();
      await expect(page).toHaveURL(new RegExp(`${destination.replaceAll('/', '\\/')}$`));
      await expect(link).toHaveAttribute('aria-current', 'page');
      await noOverflow(page);
    }
    for (const path of workspace.routes) {
      await page.evaluate(async (path) => {
        const app = (
          window as unknown as {
            ng: {
              getComponent(element: Element | null): {
                router: { navigateByUrl(path: string): Promise<boolean> };
              };
            };
          }
        ).ng.getComponent(document.querySelector('app-root'));
        await app.router.navigateByUrl(path);
      }, path);
      await expect(page).toHaveURL(new RegExp(`${path.replaceAll('/', '\\/')}$`));
      await page.evaluate(() => document.fonts.ready);
      await noOverflow(page);
      await expect(nav).toBeVisible();
      await expect(
        page.locator(
          'header button:has(svg[lucideRefreshCw]), .system-status, .marketplace-status-strip',
        ),
      ).toHaveCount(0);
      if (path === '/buyer/requests') {
        await expect(page.getByRole('heading', { name: 'Kebutuhan saya' })).toBeVisible();
        const filterButton = page.getByRole('button', { name: 'Filter kebutuhan', exact: true });
        const searchBounds = await page
          .getByRole('searchbox', { name: 'Cari kebutuhan' })
          .boundingBox();
        const filterBounds = await filterButton.boundingBox();
        expect(Math.abs(searchBounds!.y - filterBounds!.y)).toBeLessThanOrEqual(16);
        await expect(page.locator('#request-filters')).toBeHidden();
        await filterButton.click();
        await expect(filterButton).toHaveAttribute('aria-expanded', 'true');
        await expect(page.locator('#request-filters')).toBeVisible();
        await noOverflow(page);
        await filterButton.click();
        await expect(page.locator('#request-filters')).toBeHidden();
      }
      if (path === '/seller/requests') {
        await expect(page.locator('.load-failure')).toHaveCount(0);
        await expect(page.locator('.opportunity-card')).toHaveCount(1);
      }
      if (path === '/dashboard' && workspace.role === 'VENDOR') {
        await expect(page.locator('.priority-queue strong').first()).not.toHaveCSS(
          'color',
          'rgb(255, 255, 255)',
        );
        const queue = await page.locator('.priority-queue').boundingBox();
        expect(queue!.height).toBeLessThan(200);
      }
      if (path === '/admin/configuration') {
        const tabs = page.getByRole('tablist', { name: 'Bagian konfigurasi' });
        for (const name of ['Kategori & atribut', 'Pustaka tipe', 'Kebijakan']) {
          const tab = tabs.getByRole('tab', { name, exact: true });
          await tab.click();
          await expect(tab).toHaveAttribute('aria-selected', 'true');
          await noOverflow(page);
          await page.screenshot({
            path: info.outputPath(`configuration-${name.split(' ')[0]}.png`),
            fullPage: true,
            scale: 'css',
          });
        }
      }
      await page.screenshot({
        path: info.outputPath(`${path.replaceAll('/', '-')}.png`),
        fullPage: true,
        scale: 'css',
      });
      if (path === '/admin/listings' || path === '/admin/verifications') {
        await expect(page.locator('.brief-stats dd').first()).not.toHaveCSS(
          'color',
          'rgb(255, 255, 255)',
        );
        const detail = page.locator('.review-detail');
        const queue = page.locator('.queue-item');
        await expect(detail).toBeHidden();
        await expect(queue.first()).toBeVisible();
        await queue.first().click();
        const back = page.getByRole('button', { name: 'Kembali ke antrean', exact: true });
        await expect(detail).toBeVisible();
        await expect(back).toBeFocused();
        await expect(queue.first()).toBeHidden();
        await noOverflow(page);
        await page.screenshot({
          path: info.outputPath(`${path.replaceAll('/', '-')}-detail.png`),
          fullPage: true,
          scale: 'css',
        });
        await back.click();
        await expect(detail).toBeHidden();
        await expect(page.locator('.queue-item.active')).toBeFocused();
        await noOverflow(page);
      }
    }
    if (workspace.role === 'ADMIN') {
      await menuButton.click();
      await dialog.getByRole('link', { name: 'Konfigurasi marketplace' }).click();
      await expect(page).toHaveURL(/\/admin\/configuration$/);
      await expect(dialog).toBeHidden();
    }
    await menuButton.click();
    await dialog.getByRole('button', { name: 'Keluar', exact: true }).click();
    await expect(page).toHaveURL(/\/auth$/);
    await expect(nav).toBeHidden();
    expect(pageErrors).toEqual([]);
  });
}

test('buyer uses mobile catalog filters without losing two-column browsing', async ({
  page,
}, info) => {
  test.skip(!info.project.name.startsWith('mobile'));
  await enterWorkspace(page, 'BUYER', '/rentals');
  await expect(page.getByRole('complementary', { name: 'Filter pencarian' })).toBeHidden();
  const cards = page.locator('.listing-grid .listing-card');
  expect(await cards.count()).toBeGreaterThanOrEqual(2);
  const first = await cards.nth(0).boundingBox();
  const second = await cards.nth(1).boundingBox();
  expect(first!.y).toBe(second!.y);
  expect(second!.x).toBeGreaterThan(first!.x);
  await page.getByRole('button', { name: /^Filter/ }).click();
  const filters = page.getByRole('complementary', { name: 'Filter pencarian' });
  await expect(filters).toBeVisible();
  await filters.getByRole('button', { name: 'Terapkan', exact: true }).click();
  await expect(filters).toBeHidden();
  await noOverflow(page);
});

test('guest mobile login stays above the fold without workspace navigation', async ({
  page,
}, info) => {
  test.skip(!info.project.name.startsWith('mobile'));
  await page.goto('/auth');
  const heading = page.getByRole('heading', { name: 'Masuk ke akun' });
  await expect(heading).toBeVisible();
  expect((await heading.boundingBox())!.y).toBeLessThan(200);
  await expect(page.getByRole('button', { name: 'Masuk', exact: true })).toBeInViewport();
  await expect(page.getByRole('navigation', { name: 'Navigasi mobile', exact: true })).toBeHidden();
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('mobile-login.png') });
});

test('admin operational areas remain reachable by touch', async ({ page }, info) => {
  test.skip(!info.project.name.startsWith('mobile'));
  await enterWorkspace(page, 'ADMIN', '/admin');
  const areas = page.getByRole('navigation', { name: 'Area operasional', exact: true });
  for (const name of ['Marketplace', 'Keuangan', 'Aktivitas', 'Penyimpanan', 'Ringkasan']) {
    const tab = areas.getByRole('tab', { name, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await noOverflow(page);
  }
});

test('buyer request card hierarchy and order summary stay balanced', async ({ page }, info) => {
  const request: ServiceRequest = {
    id: 'request-crane-layout',
    buyerId: 'demo-buyer',
    requestType: 'OTHER',
    title: 'Mobile Crane 25 Ton untuk Instalasi Mesin',
    description:
      'Membutuhkan mobile crane, operator, dan rigging dasar untuk instalasi mesin industri.',
    originLocation: 'Tangerang',
    startAt: '2026-10-22T05:39:00.000Z',
    endAt: '2026-10-23T05:39:00.000Z',
    maxBudget: 9000000,
    currency: 'IDR',
    status: 'ON_AUCTION',
    createdAt: '2026-09-30T03:39:00.000Z',
  };
  await enterWorkspace(page, 'BUYER', '/buyer/requests', [request]);
  const card = page.locator('.requirement-card');
  await expect(card).toHaveCount(1);
  await expect(card.getByRole('heading', { name: request.title })).toBeVisible();
  await expect(card.locator('.offer-summary.is-empty strong')).toHaveText('Belum ada penawaran');
  await expect(card.locator('.budget-fact dd')).toContainText('9.000.000');
  await expect(card.locator('.schedule-time')).toContainText('23');
  await noOverflow(page);
  const mobile = info.project.name.startsWith('mobile');
  if (mobile) {
    const budget = await card
      .locator('.budget-fact dd')
      .evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
    const offer = await card
      .locator('.offer-summary.is-empty strong')
      .evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
    expect(budget).toBeGreaterThan(offer);
    const action = card.locator('.request-detail-link');
    expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await card.locator('.request-detail-link').scrollIntoViewIfNeeded();
  if (mobile) {
    const actionBounds = await card.locator('.request-detail-link').boundingBox();
    const navBounds = await page
      .getByRole('navigation', { name: 'Navigasi mobile', exact: true })
      .boundingBox();
    expect(actionBounds!.y + actionBounds!.height).toBeLessThanOrEqual(navBounds!.y);
  }
  await card.screenshot({ path: info.outputPath('buyer-crane-request.png'), scale: 'css' });
  await card.locator('.request-detail-link').click();
  await expect(page).toHaveURL(/\/buyer\/requests\/request-crane-layout$/);
  await page.evaluate(async () => {
    const app = (
      window as unknown as {
        ng: {
          getComponent(element: Element | null): {
            router: { navigateByUrl(path: string): Promise<boolean> };
          };
        };
      }
    ).ng.getComponent(document.querySelector('app-root'));
    await app.router.navigateByUrl('/orders');
  });
  const overview = page.locator('.orders-overview');
  await expect(overview).toBeVisible();
  const metrics = await overview.locator('.overview-metrics > div').all();
  expect(metrics).toHaveLength(3);
  if (mobile) {
    const rectangles = await Promise.all(metrics.map((metric) => metric.boundingBox()));
    const widths = rectangles.map((rectangle) => rectangle!.width);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
    const values = await Promise.all(metrics.map((metric) => metric.locator('dd').boundingBox()));
    expect(
      Math.max(...values.map((value) => value!.y)) - Math.min(...values.map((value) => value!.y)),
    ).toBeLessThanOrEqual(1);
    await expect(overview).toHaveCSS('border-left-width', '0px');
  }
  await noOverflow(page);
  await overview.screenshot({ path: info.outputPath('buyer-order-summary.png'), scale: 'css' });
});

test('seller recent listings show real photos and compact clickable rows', async ({
  page,
}, info) => {
  await enterWorkspace(page, 'VENDOR', '/dashboard');
  const section = page.locator('.seller-home .latest-section');
  const rows = section.locator('.recent-listing');
  await expect(rows).toHaveCount(3);
  const image = rows.first().locator('img');
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await rows.first().scrollIntoViewIfNeeded();
  if (info.project.name.startsWith('mobile')) {
    const heading = await section.locator('header').boundingBox();
    const row = await rows.first().boundingBox();
    expect(row!.y - heading!.y - heading!.height).toBeLessThanOrEqual(16);
    expect(row!.height).toBeGreaterThanOrEqual(100);
    await expect(rows.first().locator('.item-status')).toHaveCSS(
      'background-color',
      'rgba(0, 0, 0, 0)',
    );
  }
  await noOverflow(page);
  await section.screenshot({ path: info.outputPath('seller-recent-listings.png'), scale: 'css' });
  const destination = await rows.first().getAttribute('href');
  await rows.first().click();
  await expect(page).toHaveURL(new RegExp(`${destination}$`));
});

for (const role of ['BUYER', 'VENDOR', 'ADMIN'] as const) {
  test(`${role} notifications keep aligned edges and touch actions`, async ({ page }, info) => {
    await enterWorkspace(page, role, '/notifications');
    await page.evaluate(() => {
      const component = (
        window as unknown as {
          ng: {
            getComponent(element: Element | null): {
              session: { user(): { id: string } };
              store: { notifications: { set(items: Notification[]): void } };
            };
          };
        }
      ).ng.getComponent(document.querySelector('app-notifications-page'));
      const notification: Notification = {
        id: 'seller-notification-layout',
        userId: component.session.user().id,
        type: 'RENTAL_EXPIRED',
        title: 'Booking kedaluwarsa',
        message: 'Slot tersedia kembali karena buyer tidak menyelesaikan pembayaran tepat waktu.',
        referenceType: 'RENTAL_ORDER',
        referenceId: 'rental-layout',
        readAt: null,
        createdAt: '2026-09-30T04:09:00.000Z',
      };
      component.store.notifications.set([
        notification,
        {
          ...notification,
          id: 'seller-notification-read-layout',
          title: 'Booking alat berat untuk instalasi mesin sudah dikonfirmasi',
          readAt: '2026-09-30T04:10:00.000Z',
        },
      ]);
    });
    const inbox = page.locator('.notification-inbox');
    const rows = inbox.locator('.notification-item');
    await expect(rows).toHaveCount(2);
    const first = rows.first();
    const readButton = first.getByRole('button', { name: 'Tandai dibaca: Booking kedaluwarsa' });
    await expect(readButton).toBeVisible();
    await expect(first).toHaveCSS('box-shadow', 'none');
    await expect(first).toHaveCSS('background-color', 'rgb(234, 243, 240)');
    await expect(rows.nth(1)).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await page.evaluate(() => document.fonts.ready);
    await noOverflow(page);
    if (role === 'VENDOR' && info.project.name.startsWith('mobile')) {
      const heading = await first.locator('.notification-heading').boundingBox();
      const secondHeading = await rows.nth(1).locator('.notification-heading').boundingBox();
      expect(heading!.x).toBe(secondHeading!.x);
      const description = await first.locator('.notification-content > p').boundingBox();
      const row = await first.boundingBox();
      const actions = await first.locator('.notification-actions').boundingBox();
      const leftInset = description!.x - row!.x;
      const rightInset = row!.x + row!.width - description!.x - description!.width;
      expect(leftInset).toBeGreaterThanOrEqual(14);
      expect(Math.abs(leftInset - rightInset)).toBeLessThanOrEqual(1);
      expect(Math.abs(actions!.width - description!.width)).toBeLessThanOrEqual(1);
      expect((await readButton.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect((await first.locator('.open-button').boundingBox())!.height).toBeGreaterThanOrEqual(
        44,
      );
    }
    await inbox.screenshot({
      path: info.outputPath('seller-notifications-aligned.png'),
      scale: 'css',
    });
    const before = await first.locator('.notification-title').boundingBox();
    await readButton.click();
    await expect(first).not.toHaveClass(/unread/);
    await expect(first).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    const after = await first.locator('.notification-title').boundingBox();
    expect(before!.x).toBe(after!.x);
    await page.getByRole('button', { name: /^Belum dibaca/ }).click();
    await expect(rows).toHaveCount(0);
    await page.getByRole('button', { name: /^Sudah dibaca/ }).click();
    await expect(rows).toHaveCount(2);
    await rows.first().getByRole('button', { name: 'Buka detail' }).click();
    await expect(page).toHaveURL(/\/orders\/rentals\/rental-layout$/);
  });
}

test('order overview and seller verification connectors use a neutral layout', async ({
  page,
}, info) => {
  await enterWorkspace(page, 'BUYER', '/orders');
  const overview = page.locator('.orders-overview');
  await expect(overview).toBeVisible();
  await expect(overview).toHaveCSS(
    'background-color',
    info.project.name.startsWith('mobile') ? 'rgba(0, 0, 0, 0)' : 'rgb(255, 255, 255)',
  );
  const metricColors = await overview
    .locator('.overview-metrics dd')
    .evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).color));
  expect(new Set(metricColors).size).toBe(1);
  await expect(page.locator('.orders-header button')).toHaveCount(0);
  await noOverflow(page);
  await overview.screenshot({ path: info.outputPath('neutral-order-overview.png'), scale: 'css' });
  await enterWorkspace(page, 'VENDOR', '/orders');
  if (!info.project.name.startsWith('mobile')) {
    const firstStep = page.locator('.seller-order-brief li').first();
    expect(await firstStep.evaluate((node) => getComputedStyle(node, '::after').position)).toBe(
      'static',
    );
    await page
      .locator('.seller-order-brief')
      .screenshot({ path: info.outputPath('seller-order-steps.png'), scale: 'css' });
  }
  await page.evaluate(async () => {
    const app = (
      window as unknown as {
        ng: {
          getComponent(node: Element | null): {
            router: { navigateByUrl(path: string): Promise<boolean> };
          };
        };
      }
    ).ng.getComponent(document.querySelector('app-root'));
    await app.router.navigateByUrl('/verifications');
  });
  await expect(page.locator('.status-summary')).toHaveCSS('border-left-width', '0px');
  const progress = page.locator('.verification-progress');
  await expect(progress.locator('li')).toHaveCount(3);
  if (!info.project.name.startsWith('mobile')) {
    expect(
      await progress
        .locator('li')
        .first()
        .evaluate((node) => getComputedStyle(node, '::after').position),
    ).toBe('static');
  }
  await noOverflow(page);
  await page
    .locator('.status-overview')
    .screenshot({ path: info.outputPath('seller-verification-steps.png'), scale: 'css' });
});
