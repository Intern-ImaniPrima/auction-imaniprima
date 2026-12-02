import { expect, test } from '@playwright/test';

test('seller opportunity actions stay inside their cards and open by click and keyboard', async ({
  page,
}, testInfo) => {
  const user = {
    id: 'fixture-layout-seller',
    name: 'Seller Armada Fixture',
    email: 'layout@example.test',
    roles: ['VENDOR'],
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
  };
  const auction = {
    id: 'fixture-layout-auction',
    creatorId: 'fixture-buyer',
    auctionType: 'REVERSE',
    status: 'OPEN',
    title: 'Distribusi Perlengkapan Acara Jakarta selama Tiga Hari',
    startAt: new Date(Date.now() - 3600000).toISOString(),
    endAt: new Date(Date.now() + 86400000).toISOString(),
    startingPrice: 8000000,
    currency: 'IDR',
    serviceRequest: {
      id: 'fixture-layout-request',
      buyerId: 'fixture-buyer',
      categoryId: 'fixture-truck',
      category: { id: 'fixture-truck', name: 'Sewa Truk' },
      requestType: 'OTHER',
      title: 'Distribusi Perlengkapan Acara Jakarta selama Tiga Hari',
      description:
        'Dua truk box untuk mengangkut perlengkapan acara. Termasuk pengemudi dan waktu muat.',
      originLocation: 'Cakung Barat, Cakung, Kota Administrasi Jakarta Timur',
      startAt: new Date(Date.now() + 172800000).toISOString(),
      endAt: new Date(Date.now() + 432000000).toISOString(),
      status: 'ON_AUCTION',
      quantity: 2,
      currency: 'IDR',
      requestedAttributeValues: [],
    },
  };
  const empty = { items: [], meta: { page: 1, limit: 6, total: 0, totalPages: 0 } };
  const unexpected: string[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname.replace('/api/v1', '');
    let data: unknown;
    if (pathname === '/auth/session') {
      data = { user, tokens: { accessToken: 'nonsecret-layout-fixture', tokenType: 'Bearer' } };
    } else if (pathname === '/auctions/opportunities') {
      data = {
        ...empty,
        items: [
          { auction, eligibleListingCount: 0 },
          { auction: { ...auction, id: 'fixture-layout-second' }, eligibleListingCount: 0 },
        ],
        meta: { page: 1, limit: 6, total: 2, totalPages: 1 },
        facets: { all: 2, matched: 0, urgent: 0 },
      };
    } else if (pathname === `/auctions/${auction.id}`) data = auction;
    else if (pathname === '/bids/me')
      data = { ...empty, facets: { all: 0, ACTIVE: 0, WINNING: 0, REJECTED: 0, WITHDRAWN: 0 } };
    else if (pathname === '/users/me') data = user;
    else if (pathname === '/chat/unread-count') data = { unread: 0 };
    else if (pathname === '/health') data = { status: 'ok' };
    else if (['/assets/me', '/assets/bid-resources', '/notifications/me'].includes(pathname))
      data = empty;
    else {
      unexpected.push(pathname);
      data = empty;
    }
    await route.fulfill({ json: { success: true, message: 'Fixture', data } });
  });
  await page.routeWebSocket(/\/socket\.io\//, (socket) => {
    socket.onMessage((message) => {
      if (typeof message === 'string' && message.startsWith('40'))
        socket.send('40{"sid":"layout"}');
    });
    socket.send(
      '0{"sid":"layout","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}',
    );
  });
  await page.goto('/seller/requests');
  await expect(page.locator('.opportunity-card')).toHaveCount(2);
  const cards = page.locator('.opportunity-card');
  for (const card of await cards.all()) {
    const link = card.getByRole('link', { name: 'Tinjau kebutuhan' });
    await link.scrollIntoViewIfNeeded();
    const contained = await link.evaluate((element) => {
      const card = element.closest('article')!.getBoundingClientRect();
      const link = element.getBoundingClientRect();
      return (
        link.left >= card.left &&
        link.right <= card.right &&
        link.top >= card.top &&
        link.bottom <= card.bottom
      );
    });
    expect(contained).toBe(true);
    await link.click({ trial: true });
  }
  await page.screenshot({
    path: testInfo.outputPath('seller-opportunities-visible.png'),
    fullPage: true,
  });
  await cards.first().getByRole('link', { name: 'Tinjau kebutuhan' }).click();
  await expect(page).toHaveURL(new RegExp(`/seller/requests/${auction.id}$`));
  await expect(page.locator('main h1')).toHaveText(auction.title);
  await page.getByRole('link', { name: 'Kembali ke permintaan buyer' }).click();
  const title = page.locator('.opportunity-card h2 a').first();
  await title.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/seller/requests/${auction.id}$`));
  expect(unexpected).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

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
    } else if (path === '/meta/booking-policy') {
      data = {
        userId: user.id,
        verificationStatus: 'VERIFIED',
        sellerKybRequired: false,
        buyerKycRequired: false,
        buyerKycThresholdAmount: null,
        listingApprovalRequired: false,
        defaultCurrency: 'IDR',
      };
    } else if (
      [
        '/orders/me',
        '/rentals/me',
        '/payments/me',
        '/wallet/transactions',
        '/notifications/me',
        '/categories',
        '/public/categories',
      ].includes(path)
    ) {
      data = { items: [], meta: { page: 1, limit: 100, total: 0, totalPages: 0 } };
    } else if (path === '/rentals/catalog' || path === '/public/catalog') {
      data = {
        items: [],
        meta: { page: 1, limit: 1, total: 0, totalPages: 0 },
        facets: { categoryCounts: {} },
      };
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
