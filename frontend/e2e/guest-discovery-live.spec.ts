import { expect, test } from '@playwright/test';

test('public Reverse browsing shows real published requests and authenticates only on participation', async ({
  page,
  request,
  baseURL,
}, info) => {
  test.setTimeout(60000);
  if (baseURL !== 'http://127.0.0.1:4306')
    throw new Error('This write fixture requires the dedicated existing Codex QA stack4306/3206');
  const signIn = async (email: string) => {
    const response = await request.post('/api/v1/auth/login', {
      data: { email, password: 'ImaniPrima@2026' },
    });
    expect(response.status()).toBe(200);
    return { Authorization: `Bearer ${(await response.json()).data.tokens.accessToken}` };
  };
  const admin = await signIn('admin1@imaniprima.local');
  const buyer = await signIn('buyer1@imaniprima.local');
  const key = `qa-public-${Date.now()}-${info.project.name}`;
  let categoryId: string | undefined, requestId: string | undefined, auctionId: string | undefined;
  try {
    const category = await request.post('/api/v1/categories', {
      headers: admin,
      data: { name: 'QA Jelajah Sewa Kapal', slug: key, durationUnit: 'hour' },
    });
    expect(category.status()).toBe(201);
    categoryId = (await category.json()).data.id;
    const demand = await request.post('/api/v1/service-requests', {
      headers: buyer,
      data: {
        categoryId,
        requestType: 'OTHER',
        title: 'Sewa dua kapal untuk survei pesisir',
        description:
          'Dua kapal setara untuk survei pesisir selama tiga jam, termasuk kru dan perlengkapan keselamatan.',
        startAt: new Date(Date.now() + 3 * 86400000).toISOString(),
        endAt: new Date(Date.now() + 3 * 86400000 + 3 * 3600000).toISOString(),
        quantity: 2,
        maxBudget: 1000000,
        currency: 'IDR',
        status: 'OPEN',
        metadata: {
          referenceImages: [
            { url: '/images/curated/vessel-01.jpg', alt: 'Kapal referensi untuk survei pesisir' },
          ],
        },
      },
    });
    expect(demand.status(), await demand.text()).toBe(201);
    requestId = (await demand.json()).data.id;
    const created = await request.post('/api/v1/auctions', {
      headers: buyer,
      data: {
        serviceRequestId: requestId,
        auctionType: 'REVERSE',
        title: 'Sewa dua kapal untuk survei pesisir',
        startAt: new Date(Date.now() - 60000).toISOString(),
        endAt: new Date(Date.now() + 86400000).toISOString(),
        startingPrice: 1000000,
        currency: 'IDR',
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    auctionId = (await created.json()).data.id;
    expect(
      (await request.patch(`/api/v1/auctions/${auctionId}/publish`, { headers: buyer })).status(),
    ).toBe(200);
    const errors: string[] = [],
      mutations: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (req) => {
      if (req.method() === 'POST' && /\/api\/v1\/(bids|rentals|service-requests)$/.test(req.url()))
        mutations.push(req.url());
    });
    await page.goto('/beranda');
    await expect(page.locator('.marketplace-nav a[href="/lelang-balik"]')).toBeAttached();
    await expect(page.locator('a[href="/buyer/requests/new"]')).toHaveCount(0);
    await page.goto('/lelang-balik');
    await expect(page.getByRole('heading', { name: 'Lelang balik', exact: true })).toBeVisible();
    await page
      .getByRole('combobox', { name: 'Kategori lelang', exact: true })
      .selectOption(categoryId!);
    const filtered = page.waitForResponse(
      (response) =>
        response.url().includes('/api/v1/public/auctions?') &&
        new URL(response.url()).searchParams.get('categoryId') === categoryId,
    );
    await page.locator('.catalog-tools').getByRole('button', { name: 'Cari', exact: true }).click();
    expect((await filtered).status()).toBe(200);
    await expect(page.locator('.request-card')).toHaveCount(1);
    await page.locator(`.request-card h2 a[href="/lelang-balik/${auctionId}"]`).click();
    await expect(page).toHaveURL(`/lelang-balik/${auctionId}`);
    await expect(page.locator('.request-detail')).toContainText('2 unit');
    await expect(page.locator('.reference-images img')).toBeVisible();
    await expect(page.locator('.offer-summary')).toContainText('1.000.000');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath('public-reverse-detail.png'), fullPage: true });
    await page.getByRole('link', { name: 'Ajukan penawaran', exact: true }).click();
    await expect(page).toHaveURL(/\/auth\?returnUrl=/);
    expect(new URL(page.url()).searchParams.get('returnUrl')).toBe(
      `/seller/requests/${auctionId}/bid`,
    );
    expect(mutations).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    if (auctionId) await request.patch(`/api/v1/auctions/${auctionId}/cancel`, { headers: buyer });
    if (requestId)
      await request.patch(`/api/v1/service-requests/${requestId}/cancel`, { headers: buyer });
    if (categoryId)
      await request.patch(`/api/v1/categories/${categoryId}`, {
        headers: admin,
        data: { status: 'ARCHIVED' },
      });
  }
});
