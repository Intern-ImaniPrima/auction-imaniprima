import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

test('Direct and Reverse share stock, occupied hours are disabled, refresh preserves selection', async ({
  page,
  request,
  baseURL,
}, info) => {
  test.setTimeout(90000);
  if (baseURL !== 'http://127.0.0.1:4306')
    throw new Error('Requires dedicated QA4306/3206; never main or mentor');
  const helper = path.resolve(
    '../backend/test-results/availability-actions-2026-11-17/fixture.cjs',
  );
  const fixture = JSON.parse(
    execFileSync(process.execPath, [helper, 'prepare'], { encoding: 'utf8', windowsHide: true }),
  );
  async function login(email: string) {
    const result = await request.post('/api/v1/auth/login', {
      data: { email, password: 'ImaniPrima@2026' },
    });
    expect(result.status()).toBe(200);
    return { Authorization: `Bearer ${(await result.json()).data.tokens.accessToken}` };
  }
  const buyer = await login('buyer1@imaniprima.local'),
    buyer2 = await login('buyer2@imaniprima.local'),
    seller = await login('vendor1@imaniprima.local');
  let directId: string | undefined,
    requestId: string | undefined,
    auctionId: string | undefined,
    reverseId: string | undefined;
  try {
    const direct = await request.post('/api/v1/rentals', {
      headers: buyer,
      data: {
        availabilityId: fixture.slot,
        startAt: fixture.startAt,
        endAt: fixture.endAt,
        quantity: 1,
      },
    });
    expect(direct.status(), await direct.text()).toBe(201);
    directId = (await direct.json()).data.id;
    const demand = await request.post('/api/v1/service-requests', {
      headers: buyer2,
      data: {
        categoryId: fixture.category,
        requestType: 'OTHER',
        title: 'Dua truk untuk pengiriman lokal',
        description: 'Dua truk setara selama tiga jam untuk distribusi lokal.',
        startAt: fixture.startAt,
        endAt: fixture.endAt,
        quantity: 2,
        maxBudget: 600000,
        currency: 'IDR',
        status: 'OPEN',
      },
    });
    expect(demand.status(), await demand.text()).toBe(201);
    requestId = (await demand.json()).data.id;
    const auction = await request.post('/api/v1/auctions', {
      headers: buyer2,
      data: {
        serviceRequestId: requestId,
        auctionType: 'REVERSE',
        title: 'Dua truk untuk pengiriman lokal',
        startAt: new Date(Date.now() - 60000).toISOString(),
        endAt: new Date(Date.now() + 3600000).toISOString(),
        startingPrice: 600000,
        currency: 'IDR',
      },
    });
    expect(auction.status(), await auction.text()).toBe(201);
    auctionId = (await auction.json()).data.id;
    expect(
      (await request.patch(`/api/v1/auctions/${auctionId}/publish`, { headers: buyer2 })).status(),
    ).toBe(200);
    const bid = await request.post('/api/v1/bids', {
      headers: seller,
      data: { auctionId, assetId: fixture.id, amount: 600000, quantity: 2, currency: 'IDR' },
    });
    expect(bid.status(), await bid.text()).toBe(201);
    const award = await request.patch(`/api/v1/auctions/${auctionId}/select-winner`, {
      headers: buyer2,
      data: { bidId: (await bid.json()).data.id },
    });
    expect(award.status(), await award.text()).toBe(200);
    reverseId = (await award.json()).data.order.id;
    const conflict = await request.post('/api/v1/rentals', {
      headers: buyer,
      data: {
        availabilityId: fixture.slot,
        startAt: fixture.startAt,
        endAt: fixture.endAt,
        quantity: 1,
      },
    });
    expect(conflict.status()).toBe(409);
    await page.goto(`/rentals/${fixture.id}`);
    await expect(page.locator('button.submit-button')).toBeDisabled();
    await expect(
      page.getByLabel('Jam Mulai sewa', { exact: true }).locator('option[value="10"]'),
    ).toHaveJSProperty('disabled', true);
    expect(await page.locator('.time-chip[data-state="booked"]').count()).toBeGreaterThanOrEqual(3);
    const inputs = page.locator('.booking-range-fields input, .booking-range-fields select');
    const selection = await inputs.evaluateAll((elements) =>
      elements.map((element) => (element as HTMLInputElement).value),
    );
    await page.screenshot({ path: info.outputPath('01-full-capacity.png'), fullPage: true });
    expect(
      (await request.patch(`/api/v1/orders/${reverseId}/cancel`, { headers: buyer2 })).status(),
    ).toBe(200);
    reverseId = undefined;
    await page.getByRole('button', { name: 'Perbarui ketersediaan', exact: true }).click();
    await expect(page.locator('.quantity-picker')).toContainText('2 dari 3 unit tersedia');
    await expect(page.locator('button.submit-button')).toBeEnabled();
    await expect(
      page.getByLabel('Jam Mulai sewa', { exact: true }).locator('option[value="10"]'),
    ).toHaveJSProperty('disabled', false);
    expect(
      await inputs.evaluateAll((elements) =>
        elements.map((element) => (element as HTMLInputElement).value),
      ),
    ).toEqual(selection);
    await page.screenshot({ path: info.outputPath('02-partial-capacity.png'), fullPage: true });
  } finally {
    if (reverseId) await request.patch(`/api/v1/orders/${reverseId}/cancel`, { headers: buyer2 });
    if (directId) await request.patch(`/api/v1/rentals/${directId}/cancel`, { headers: buyer });
    if (auctionId) await request.patch(`/api/v1/auctions/${auctionId}/cancel`, { headers: buyer2 });
    if (requestId)
      await request.patch(`/api/v1/service-requests/${requestId}/cancel`, { headers: buyer2 });
    execFileSync(process.execPath, [helper, 'cleanup', fixture.id], { windowsHide: true });
  }
});

for (const role of ['admin', 'seller', 'buyer'] as const) {
  test(`${role} page inventory and safe tab/menu interactions`, async ({ page, baseURL }, info) => {
    test.setTimeout(120000);
    if (baseURL !== 'http://127.0.0.1:4306')
      throw new Error('Read-only role audit requires dedicated QA4306');
    await page.goto('/auth');
    await page
      .getByLabel('Email', { exact: true })
      .fill(role === 'seller' ? 'vendor1@imaniprima.local' : `${role}1@imaniprima.local`);
    await page.getByLabel('Password', { exact: true }).fill('ImaniPrima@2026');
    await page.getByRole('button', { name: 'Masuk', exact: true }).click();
    await expect(page).not.toHaveURL(/\/auth$/);
    const routes =
      role === 'admin'
        ? [
            '/admin',
            '/admin?section=orders',
            '/admin?section=finance',
            '/admin?section=activity',
            '/admin?section=storage',
            '/admin/listings',
            '/admin/verifications',
            '/admin/configuration',
            '/notifications',
            '/account/security',
          ]
        : role === 'seller'
          ? [
              '/dashboard',
              '/assets',
              '/seller/requests',
              '/orders',
              '/tracking',
              '/chat',
              '/notifications',
              '/account/security',
              '/verifications',
            ]
          : [
              '/peta',
              '/beranda',
              '/rentals',
              '/lelang-balik',
              '/buyer/requests',
              '/orders',
              '/finance',
              '/chat',
              '/notifications',
              '/account/security',
              '/verifications',
            ];
    const errors: string[] = [],
      report = [];
    page.on('pageerror', (error) => errors.push(error.message));
    for (const route of routes) {
      await page.goto(route);
      await expect(page.locator('main h1').first()).toBeVisible();
      await expect(page.locator('main app-spinner')).toHaveCount(0);
      const buttons = await page.locator('main button:visible').evaluateAll((elements) =>
        elements.map((element) => ({
          label: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 100),
          disabled: (element as HTMLButtonElement).disabled,
          type: (element as HTMLButtonElement).type,
        })),
      );
      const tabs = page.locator('main [role="tab"]:visible');
      let testedTabs = 0;
      for (let at = 0; at < Math.min(await tabs.count(), 4); at++) {
        const tab = tabs.nth(at);
        if (await tab.isEnabled()) {
          await tab.click();
          await expect(tab).toHaveAttribute('aria-selected', 'true');
          testedTabs++;
        }
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);
      report.push({ route, buttons, testedTabs });
    }
    expect(errors).toEqual([]);
    fs.writeFileSync(info.outputPath(`${role}-actions.json`), JSON.stringify(report, null, 2));
  });
}
