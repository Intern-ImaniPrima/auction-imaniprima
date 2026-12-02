import { expect, Page, test } from '@playwright/test';
import type { RentalCatalogListing } from '../src/app/core/rental-api.service';

async function stubRecoveryCatalog(page: Page): Promise<URLSearchParams[]> {
  const requests: URLSearchParams[] = [];
  const items = Array.from({ length: 4 }, (_, index) => ({
    asset: {
      id: `map-recovery-${index}`,
      ownerId: 'map-seller',
      name: `Produk peta ${index + 1}`,
      categoryId: 'equipment',
      category: { id: 'equipment', name: 'Peralatan', slug: 'equipment', status: 'ACTIVE' },
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Jakarta Selatan',
      metadata: { address: { provinceCode: '31', regencyCode: '31.74' } },
      createdAt: '2026-01-01T00:00:00Z',
    },
    slots: [
      {
        id: `map-slot-${index}`,
        assetId: `map-recovery-${index}`,
        startAt: '2099-01-01T00:00:00Z',
        endAt: '2099-12-31T00:00:00Z',
        status: 'AVAILABLE',
        priceAmount: 100000,
        currency: 'IDR',
      },
    ],
  }));
  await page.route('**/api/v1/public/catalog?*', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    requests.push(params);
    const matches = params.get('categoryId') === 'empty-category' ? [] : items;
    await route.fulfill({
      json: {
        data: {
          items: matches,
          meta: { page: 1, limit: 24, total: matches.length, totalPages: matches.length ? 1 : 0 },
          facets: {
            availableSlotCount: matches.length,
            verifiedListingCount: 0,
            locationCount: matches.length ? 1 : 0,
            categoryCounts: {},
          },
        },
      },
    });
  });
  return requests;
}

async function expectViewportMap(page: Page): Promise<void> {
  const viewport = page.viewportSize()!;
  const box = await page.locator('.map-canvas').boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeCloseTo(0);
  expect(box!.y).toBeCloseTo(0);
  expect(box!.width).toBeCloseTo(viewport.width);
  expect(box!.height).toBeCloseTo(viewport.height);
  expect(
    await page.locator('.map-canvas').evaluate((element) => getComputedStyle(element).maskImage),
  ).toBe('none');
  expect(
    await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      height: document.documentElement.scrollHeight,
    })),
  ).toEqual({ width: viewport.width, height: viewport.height });
  await expect(page.locator('.footer-placeholder')).toHaveCount(0);
}

test('map reaches every viewport edge and transparent header gaps allow map gestures', async ({
  page,
}, info) => {
  await page.goto('/peta');
  await expect(page.locator('.map-shell')).toBeVisible();
  await expect(page.locator('.map-loading')).toHaveCount(0);
  await expectViewportMap(page);
  const mapGap = await page.evaluate(() =>
    Boolean(document.elementFromPoint(4, 40)?.closest('.map-canvas')),
  );
  expect(mapGap).toBe(true);
  const region = page.getByRole('region', { name: /^Peta produk/ });
  await region.click({ position: { x: 4, y: 40 } });
  const width = page.viewportSize()!.width;
  await page.mouse.move(width / 2, 350);
  await page.mouse.down();
  await page.mouse.move(width / 2 - 80, 400, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('.ol-viewport')).toBeVisible();
  await page.screenshot({ path: info.outputPath('edge-to-edge-map.png') });
});

test('floating controls and area results stay clear of the header and navigation', async ({
  page,
}, info) => {
  // Legacy seed locations are free text; supply locatable regions for this layout fixture only.
  await page.route('**/api/v1/public/catalog?*', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: { items: RentalCatalogListing[] } };
    for (const { asset } of body.data.items) {
      asset.metadata = {
        ...asset.metadata,
        address: { provinceCode: '31', regencyCode: '31.74' },
      };
    }
    await route.fulfill({ response, json: body });
  });
  await page.goto('/peta');
  const area = page.getByRole('combobox', { name: 'Area', exact: true });
  await expect(area).toBeVisible();
  const mobile = page.viewportSize()!.width <= 760;
  const header = await page
    .locator(mobile ? '.mobile-app-bar' : '.marketplace-header')
    .boundingBox();
  const tools = await page.locator('.map-tools').boundingBox();
  if (!mobile && page.viewportSize()!.width > 1200) {
    const search = await page.locator('.header-search').boundingBox();
    expect(Math.abs(tools!.y + tools!.height / 2 - search!.y - search!.height / 2)).toBeLessThan(2);
    expect(tools!.x).toBeGreaterThan(search!.x + search!.width + 16);
  } else {
    expect(tools!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
  }
  if (!mobile) {
    const drawer = page.locator('.drawer-handle');
    await drawer.click();
    await expect(drawer).toHaveAttribute('aria-expanded', 'true');
    await drawer.press('Escape');
    await expect(drawer).toHaveAttribute('aria-expanded', 'false');
  }
  await area.selectOption({ index: 1 });
  await expect(page.locator('.map-panel')).toBeVisible();
  const panel = await page.locator('.map-panel').boundingBox();
  expect(panel!.y).toBeGreaterThanOrEqual(tools!.y + tools!.height);
  if (mobile) {
    const tabs = await page.locator('.mobile-navigation').boundingBox();
    expect(panel!.y + panel!.height).toBeLessThanOrEqual(tabs!.y);
    const attribution = await page.locator('.ol-attribution').boundingBox();
    expect(attribution!.y + attribution!.height).toBeLessThanOrEqual(tabs!.y);
  }
  await page.screenshot({ path: info.outputPath('area-panel-and-header.png') });
  await page.getByRole('button', { name: 'Tutup daftar produk' }).click();
  await expect(page.locator('.map-panel')).toHaveCount(0);
  const input = page.locator(mobile ? '#app-search-input' : '#header-search-input');
  await input.fill('peralatan');
  await input.press('Enter');
  await expect(page).toHaveURL(/\/peta\?q=peralatan/);
  await expect(page.locator('.map-loading')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'wait' });
});

test('approved desktop controls align and categories scroll outside their rounded edges', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.route('**/api/v1/public/catalog?*', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: { items: RentalCatalogListing[] } };
    for (const { asset } of body.data.items) {
      asset.metadata = { ...asset.metadata, address: { provinceCode: '31', regencyCode: '31.74' } };
    }
    await route.fulfill({ response, json: body });
  });
  await page.goto('/peta');
  await expect(page.locator('.map-loading')).toHaveCount(0);
  const search = await page.locator('.header-search').boundingBox();
  const tools = await page.locator('.map-tools').boundingBox();
  const login = await page.locator('.marketplace-actions .marketplace-sign-in').boundingBox();
  const logo = await page.locator('.marketplace-brand-logo:visible').boundingBox();
  const center = (box: NonNullable<typeof search>) => box.y + box.height / 2;
  expect(Math.abs(center(tools!) - center(search!))).toBeLessThan(2);
  expect(Math.abs(center(login!) - center(search!))).toBeLessThan(2);
  expect(Math.abs(center(logo!) - center(search!))).toBeLessThan(2);
  expect(tools!.x).toBeGreaterThan(search!.x + search!.width + 16);
  expect(tools!.x + tools!.width).toBeLessThanOrEqual(login!.x - 16);
  // The logo source includes a transparent 15px inset at source height 90px.
  expect(1920 - login!.x - login!.width).toBeCloseTo(logo!.x + logo!.height / 6, 0);
  await expect(page.locator('.marketplace-nav')).toHaveCount(0);
  const loginStyle = await page
    .locator('.marketplace-actions .marketplace-sign-in')
    .evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        background: style.backgroundColor,
        border: style.borderTopColor,
        color: style.color,
        radius: parseFloat(style.borderRadius),
      };
    });
  expect(loginStyle.background).toBe('rgb(255, 255, 255)');
  expect(loginStyle.border).toBe(loginStyle.color);
  expect(loginStyle.radius).toBeGreaterThan(100);
  const searchButton = await page.locator('.header-search button').evaluate((el) => {
    const style = getComputedStyle(el);
    return { background: style.backgroundColor, color: style.color };
  });
  expect(searchButton.background).toBe(loginStyle.border);
  expect(searchButton.color).toBe('rgb(255, 255, 255)');
  for (const selector of ['.ol-zoom-in', '.ol-zoom-out']) {
    const radius = await page
      .locator(selector)
      .evaluate((el) => parseFloat(getComputedStyle(el).borderRadius));
    expect(radius).toBeGreaterThan(100);
  }
  await page.locator('.drawer-handle').click();
  const categoryStyle = await page.locator('.map-categories').evaluate((el) => {
    const style = getComputedStyle(el);
    const button = el.querySelector('button')!;
    return {
      background: style.backgroundColor,
      gap: parseFloat(style.gap),
      padding: parseFloat(style.paddingRight),
      gutter: style.scrollbarGutter,
      radius: parseFloat(getComputedStyle(button).borderRadius),
      rightGap: el.getBoundingClientRect().right - button.getBoundingClientRect().right,
    };
  });
  expect(categoryStyle.background).toBe('rgba(0, 0, 0, 0)');
  expect(categoryStyle.gap).toBe(2);
  expect(categoryStyle.padding).toBeGreaterThanOrEqual(12);
  expect(categoryStyle.gutter).toBe('stable');
  expect(categoryStyle.rightGap).toBeGreaterThanOrEqual(12);
  expect(categoryStyle.radius).toBeGreaterThan(100);
  await page.screenshot({ path: info.outputPath('approved-desktop-categories.png') });
  await page.unrouteAll({ behavior: 'wait' });
});

test('signed-in buyer category control stays below the logo with its drawer closed and open', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await stubRecoveryCatalog(page);
  await page.goto('/auth');
  await page.getByLabel('Email', { exact: true }).fill('buyer1@imaniprima.local');
  await page.getByLabel('Password', { exact: true }).fill('ImaniPrima@2026');
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/peta$/);
  await expect(page.locator('.map-loading')).toHaveCount(0);
  const logo = (await page.locator('.marketplace-brand-logo:visible').boundingBox())!;
  const handle = page.locator('.drawer-handle');
  for (const open of [false, true]) {
    await expect(handle).toHaveAttribute('aria-expanded', String(open));
    const box = (await handle.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(logo.y + logo.height);
    expect(box.y).toBeLessThanOrEqual(logo.y + logo.height + 24);
    expect(box.x).toBeCloseTo(24, 0);
    if (!open) await handle.click();
  }
});

test('search lists matches across regions, supports city selection and restores all results', async ({
  page,
  baseURL,
}, info) => {
  const apiOrigin =
    baseURL === 'http://localhost:4300'
      ? 'http://localhost:3200'
      : baseURL || 'http://localhost:3200';
  const response = await page.request.get(`${apiOrigin}/api/v1/public/catalog?limit=24`);
  expect(response.ok()).toBe(true);
  const catalog = await response.json();
  expect(catalog.data.items.length).toBeGreaterThanOrEqual(3);
  const samples = catalog.data.items.slice(0, 3) as RentalCatalogListing[];
  await page.route('**/api/v1/public/catalog?*', async (route) => {
    const query = new URL(route.request().url()).searchParams.get('q') || '';
    const items =
      query === 'tidak-ada-hasil'
        ? []
        : samples.map((item, i) => ({
            ...item,
            asset: {
              ...item.asset,
              name: `Truk hasil ${i + 1}`,
              baseLocation: i === 2 ? 'Wilayah belum ditentukan' : item.asset.baseLocation,
              metadata: {
                ...item.asset.metadata,
                address:
                  i === 2
                    ? {}
                    : {
                        provinceCode: i === 0 ? '31' : '32',
                        regencyCode: i === 0 ? '31.74' : '32.73',
                      },
              },
            },
          }));
    await route.fulfill({
      json: {
        ...catalog,
        data: {
          ...catalog.data,
          items,
          meta: { page: 1, limit: 24, total: items.length, totalPages: items.length ? 1 : 0 },
        },
      },
    });
  });
  await page.goto('/peta');
  const mobile = page.viewportSize()!.width <= 760;
  const input = page.locator(mobile ? '#app-search-input' : '#header-search-input');
  await input.fill('truk');
  await input.press('Enter');
  await expect(page.locator('.map-panel h2')).toHaveText('Hasil pencarian "truk"');
  await expect(page.locator('.map-panel app-rental-listing-card')).toHaveCount(3);
  await expect(page.locator('.map-panel header')).toContainText('Semua wilayah');
  expect(
    await page.locator('.map-panel').evaluate((el) => getComputedStyle(el).backgroundColor),
  ).toBe('rgb(255, 255, 255)');
  expect(
    await page
      .locator('.map-panel .listing-card')
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor),
  ).toBe('rgb(255, 255, 255)');
  const areas = page.getByRole('combobox', { name: 'Area', exact: true });
  await areas.selectOption('31.74');
  await expect(page.locator('.map-panel app-rental-listing-card')).toHaveCount(1);
  await areas.selectOption('');
  await expect(page.locator('.map-panel app-rental-listing-card')).toHaveCount(3);
  await page.screenshot({ path: info.outputPath('global-search-white-panel.png') });
  await page.getByRole('button', { name: 'Tutup daftar produk' }).click();
  await expect(page.locator('.map-panel')).toHaveCount(0);
  await expect(input).toHaveValue('truk');
  await input.fill('tidak-ada-hasil');
  await input.press('Enter');
  await expect(page.locator('.map-panel-empty')).toBeVisible();
  await input.fill('');
  await input.press('Enter');
  await expect(page.locator('.map-panel')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'wait' });
});

test('fullscreen map survives resizing and does not change other marketplace pages', async ({
  page,
}) => {
  await page.goto('/peta');
  for (const viewport of [
    { width: 834, height: 1112 },
    { width: 844, height: 390 },
    { width: 393, height: 851 },
  ]) {
    await page.setViewportSize(viewport);
    await expectViewportMap(page);
  }
  await page.goto('/beranda');
  await expect(page.locator('.map-shell')).toHaveCount(0);
  expect(
    await page
      .locator('.buyer-content')
      .evaluate((element) => parseFloat(getComputedStyle(element).paddingLeft)),
  ).toBeGreaterThan(0);
  expect(
    await page.locator('.mobile-app-bar').evaluate((element) => getComputedStyle(element).position),
  ).toBe('sticky');
  await page.goto('/peta');
  await expectViewportMap(page);
});

test('short landscape results scroll without covering map controls or mobile navigation', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await stubRecoveryCatalog(page);
  await page.goto('/peta?q=produk');
  const panel = page.locator('.map-panel');
  await expect(panel).toBeVisible();
  await expectViewportMap(page);
  const bounds = (await panel.boundingBox())!;
  const header = (await page.locator('.mobile-app-bar').boundingBox())!;
  const tabs = (await page.locator('.mobile-navigation').boundingBox())!;
  expect(bounds.y).toBeGreaterThanOrEqual(header.y + header.height);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(tabs.y);
  expect(bounds.height).toBeGreaterThan(100);
  for (const selector of ['.category-drawer', '.map-tools', '.ol-zoom', '.ol-attribution']) {
    const control = (await page.locator(selector).boundingBox())!;
    expect(control.x + control.width, selector).toBeLessThanOrEqual(bounds.x);
    expect(control.y, selector).toBeGreaterThanOrEqual(header.y + header.height);
    expect(control.y + control.height, selector).toBeLessThanOrEqual(tabs.y);
  }
  const area = page.getByRole('combobox', { name: 'Area', exact: true });
  await area.selectOption('31.74');
  const last = panel.getByRole('link', { name: 'Produk peta 4', exact: true });
  await last.scrollIntoViewIfNeeded();
  await last.click({ trial: true });
  expect(await panel.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await page.screenshot({ path: info.outputPath('short-landscape-results.png') });
  await page.getByRole('button', { name: 'Tutup daftar produk' }).click();
  await expect(panel).toHaveCount(0);
  await page.unrouteAll({ behavior: 'wait' });
});

test('empty category search keeps applied filters until the explicit category reset', async ({
  page,
}) => {
  const requests = await stubRecoveryCatalog(page);
  await page.goto('/peta?q=produk&category=empty-category');
  await expect(page.locator('.map-panel-empty')).toBeVisible();
  const reset = page.getByRole('button', { name: 'Hapus filter kategori', exact: true });
  await expect(reset).toBeVisible();
  expect(new URL(page.url()).searchParams.get('category')).toBe('empty-category');
  expect(requests.every((params) => params.get('categoryId') === 'empty-category')).toBe(true);
  await reset.click();
  await expect(page.locator('.map-panel app-rental-listing-card')).toHaveCount(4);
  const params = new URL(page.url()).searchParams;
  expect(params.get('q')).toBe('produk');
  expect(params.has('category')).toBe(false);
  expect(requests.at(-1)?.get('q')).toBe('produk');
  expect(requests.at(-1)?.has('categoryId')).toBe(false);
  await page.unrouteAll({ behavior: 'wait' });
});
