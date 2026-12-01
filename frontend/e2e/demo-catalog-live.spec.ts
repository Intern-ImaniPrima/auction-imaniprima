import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

interface Account {
  id: string;
  name: string;
  email: string;
  role: string;
}
interface Booking {
  id: string;
  buyer: string;
  seller: string;
  listing: string;
  amount: number;
  receiptNumber: string;
}
interface Request {
  id: string;
  title: string;
  buyer: string;
  winner?: string;
  orderId?: string;
  auctionId: string;
  amount?: number;
  receiptNumber?: string;
  bids: { seller: string }[];
}
const root = path.resolve('../backend/test-results/marketplace-activity-2026-10-20');
const report = JSON.parse(readFileSync(path.join(root, 'report.json'), 'utf8')) as {
  completedAt?: string;
  accounts: Account[];
  bookings: Booking[];
  requests: Request[];
  listings: { id: string; name: string; seller: string }[];
};
const privateData = JSON.parse(readFileSync(path.join(root, 'accounts.private.json'), 'utf8')) as {
  password: string;
};
if (!report.completedAt)
  throw new Error(
    'Complete the local marketplace activity script before running read-only browser checks.',
  );
const admin = {
  id: 'admin',
  name: 'Admin Demo 1',
  email: 'admin1@imaniprima.local',
  role: 'ADMIN',
};
const scenarios = [
  ...report.accounts.map((account) => ({ tag: '@desktop', account })),
  { tag: '@desktop', account: admin },
  ...[
    report.accounts.find((account) => account.role === 'BUYER')!,
    report.accounts.find((account) => account.role === 'VENDOR')!,
    admin,
  ].map((account) => ({ tag: '@mobile', account })),
];

for (const { tag, account } of scenarios) {
  test(`${tag} ${account.email}: persisted marketplace activity`, async ({
    page,
    baseURL,
  }, info) => {
    test.setTimeout(120_000);
    expect(new URL(baseURL!).origin).toBe('http://127.0.0.1:4300');
    const errors: string[] = [];
    const failedResponses: string[] = [];
    const blockedWrites: string[] = [];
    const observations: { path: string; heading: string[]; screenshot: string }[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/api/v1/**', (route) => {
      const request = route.request();
      const pathname = new URL(request.url()).pathname;
      if (request.method() !== 'GET' && !pathname.includes('/auth/')) {
        blockedWrites.push(`${request.method()} ${pathname}`);
        return route.abort('blockedbyclient');
      }
      return route.continue();
    });
    await page.goto('/auth');
    await page.getByLabel('Email', { exact: true }).fill(account.email);
    const password =
      account.role === 'ADMIN' ? process.env['DEMO_ADMIN_PASSWORD'] : privateData.password;
    if (!password) throw new Error('DEMO_ADMIN_PASSWORD is required for Admin browser checks.');
    await page.getByLabel('Password', { exact: true }).fill(password);
    const login = page.waitForResponse('**/api/v1/auth/login');
    await page.getByRole('button', { name: 'Masuk', exact: true }).click();
    expect((await login).ok()).toBe(true);
    await expect(page).not.toHaveURL(/\/auth$/);
    await page.waitForLoadState('networkidle');
    page.on('response', (response) => {
      if (response.url().includes('/api/v1/') && response.status() >= 400)
        failedResponses.push(`${response.status()} ${new URL(response.url()).pathname}`);
    });
    async function inspect(url: string, label: string) {
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      await expect(page.locator('h1')).toBeVisible();
      await expect(page).not.toHaveURL(/\/auth/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
        false,
      );
      const screenshot = `${String(observations.length + 1).padStart(2, '0')}-${label}.png`;
      observations.push({
        path: new URL(page.url()).pathname,
        heading: await page.locator('h1').allTextContents(),
        screenshot,
      });
      return screenshot;
    }
    async function capture(filename: string) {
      await page.screenshot({ path: info.outputPath(filename), fullPage: true });
    }
    if (account.role === 'BUYER') {
      const rental = report.bookings.find((item) => item.buyer === account.email)!;
      const reverse = report.requests.find((item) => item.buyer === account.email && item.orderId)!;
      const catalog = await inspect('/rentals', 'catalogue');
      await expect(
        page.getByRole('heading', { level: 1, name: 'Sewa langsung', exact: true }),
      ).toBeVisible();
      await capture(catalog);
      await capture(await inspect('/orders', 'orders'));
      const direct = await inspect(`/orders/rentals/${rental.id}`, 'paid-direct');
      await expect(page.locator('.rental-order-page')).toContainText(rental.listing);
      await capture(direct);
      const receipt = await inspect(`/orders/rentals/${rental.id}/receipt`, 'direct-receipt');
      await expect(page.getByRole('heading', { level: 1, name: 'Bukti Transaksi' })).toBeVisible();
      await expect(page.locator('.receipt-document')).toContainText(rental.receiptNumber);
      await capture(receipt);
      await capture(await inspect(`/orders/${reverse.orderId}`, 'paid-reverse'));
      const reverseReceipt = await inspect(`/orders/${reverse.orderId}/receipt`, 'reverse-receipt');
      await expect(page.locator('.receipt-document')).toContainText(reverse.receiptNumber!);
      await capture(reverseReceipt);
      await capture(await inspect('/buyer/requests', 'requests'));
    } else if (account.role === 'VENDOR') {
      const rental = report.bookings.find((item) => item.seller === account.email)!;
      const request = report.requests.find(
        (item) => !item.orderId && item.bids.some((bid) => bid.seller === account.email),
      )!;
      await capture(await inspect('/assets', 'approved-listings'));
      await capture(await inspect('/orders', 'incoming-orders'));
      await capture(await inspect(`/orders/rentals/${rental.id}`, 'seller-readiness'));
      const auction = await inspect(`/auctions/${request.auctionId}`, 'active-bid');
      await expect(
        page.getByRole('heading', { level: 1, name: request.title, exact: true }),
      ).toBeVisible();
      await expect(page.locator('article.bid-card').first()).toBeVisible();
      await capture(auction);
      await capture(await inspect('/verifications', 'approved-verification'));
    } else {
      for (const [url, label] of [
        ['/admin/verifications', 'verification-reviews'],
        ['/admin/listings', 'listing-reviews'],
        ['/admin/configuration', 'categories'],
      ]) {
        const filename = await inspect(url, label);
        if (label === 'categories')
          await page.getByRole('tab', { name: 'Kategori & atribut', exact: true }).click();
        await capture(filename);
      }
    }
    await writeFile(
      info.outputPath('observations.json'),
      JSON.stringify(
        { account: account.email, observations, errors, failedResponses, blockedWrites },
        null,
        2,
      ),
    );
    expect(blockedWrites).toEqual([]);
    expect(errors).toEqual([]);
    expect(failedResponses).toEqual([]);
  });
}
