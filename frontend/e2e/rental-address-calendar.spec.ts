import { expect, Page, test } from '@playwright/test';
import { fillDateTime } from './helpers/date-time';
import { emptyCatalog } from './helpers/catalog-fixture';

const category = {
  id: 'category-fixture',
  name: 'Ruang pertemuan',
  slug: 'meeting',
  status: 'ACTIVE',
  durationUnit: 'hour',
  attributes: [],
};
const asset = {
  id: 'asset-fixture',
  ownerId: 'seller-fixture',
  name: 'Ruang Pertemuan Melati',
  description: 'Ruang pertemuan untuk kegiatan perusahaan.',
  assetType: 'OTHER',
  categoryId: category.id,
  category,
  status: 'ACTIVE',
  baseLocation: 'Jakarta Pusat',
  defaultPriceAmount: 150000,
  metadata: { imageUrl: '/images/marketplace/venue-meeting-room.jpg' },
  createdAt: '2026-01-01T00:00:00Z',
};
const slots = [
  {
    id: 'slot-fixture',
    assetId: asset.id,
    startAt: '2099-08-10T02:00:00Z',
    endAt: '2099-08-14T10:00:00Z',
    status: 'AVAILABLE',
    priceAmount: 150000,
    currency: 'IDR',
  },
];
const paged = (items: unknown[]) => ({
  items,
  meta: { page: 1, limit: 100, total: items.length, totalPages: items.length ? 1 : 0 },
});

async function fixtures(page: Page, role: 'BUYER' | 'VENDOR', listing = asset, openings = slots) {
  const user = {
    id: role === 'VENDOR' ? listing.ownerId : 'buyer-fixture',
    name: 'UX Fixture',
    email: 'ux@example.test',
    roles: [role],
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
  };
  await page.addInitScript(() => {
    document.cookie = 'auction_session_hint=1; path=/';
  });
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    let data: unknown;
    if (path === '/auth/session')
      data = { user, tokens: { accessToken: 'nonsecret-ux-fixture', tokenType: 'Bearer' } };
    else if (path === '/chat/unread-count') data = { unread: 0 };
    else if (path === '/users/me') data = user;
    else if (path === '/health') data = { status: 'ok' };
    else if (path === '/wallet/me')
      data = { id: 'wallet-fixture', userId: user.id, balance: 1000000, currency: 'IDR' };
    else if (path === '/categories' || path === '/public/categories')
      data = paged([listing.category]);
    else if (path === '/meta/maps/config') data = { provider: 'NONE', addressSearchEnabled: false };
    else if (path === '/meta/booking-policy')
      data = {
        userId: user.id,
        verificationStatus: 'VERIFIED',
        sellerKybRequired: false,
        buyerKycRequired: false,
        buyerKycThresholdAmount: null,
        listingApprovalRequired: false,
        defaultCurrency: 'IDR',
      };
    else if (path.endsWith('/availabilities')) data = paged(openings);
    else if (path === '/assets/' + listing.id) data = listing;
    else if (path === '/assets/me' || path === '/assets') data = paged([listing]);
    else if (path.startsWith('/meta/regions/')) {
      const regions: Record<string, { code: string; name: string }[]> = {
        provinces: [
          { code: '31', name: 'DKI Jakarta' },
          { code: '32', name: 'Jawa Barat' },
        ],
        regencies: [{ code: '31.71', name: 'Jakarta Pusat' }],
        districts: [{ code: '31.71.01', name: 'Gambir' }],
        villages: [{ code: '31.71.01.1001', name: 'Gambir' }],
      };
      data = regions[path.split('/').pop()!];
    } else if (['/notifications/me', '/orders/me', '/rentals/me', '/payments/me'].includes(path))
      data = paged([]);
    else if (path === '/rentals/catalog' || path === '/public/catalog') data = emptyCatalog();
    else if (path === '/meta/upload-policy')
      data = {
        verification: { maxSizeBytes: 5 * 1024 * 1024 },
        evidence: { maxSizeBytes: 10 * 1024 * 1024, maxFiles: 5 },
        listing: { maxSizeBytes: 5 * 1024 * 1024, maxFiles: 8 },
      };
    else throw new Error(`Unexpected fixture request: ${path}`);
    await route.fulfill({ json: { success: true, message: 'Fixture', data } });
  });
  await page.routeWebSocket(/\/socket\.io\//, (socket) => {
    socket.onMessage((message) => {
      if (typeof message === 'string' && message.startsWith('40'))
        socket.send('40{"sid":"ux-fixture"}');
    });
    socket.send(
      '0{"sid":"ux-engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}',
    );
  });
}

test('seller selects a searchable hierarchical address and produk tariff', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await fixtures(page, 'VENDOR');
  await page.goto('/assets');
  await page
    .getByRole('button', { name: /Produk baru|Tambah produk|Buat produk/i })
    .first()
    .click();
  await page.getByRole('radio', { name: /Ruang pertemuan/ }).click();
  await page.getByRole('button', { name: 'Lanjut', exact: true }).click();
  await page.getByRole('button', { name: 'Provinsi', exact: true }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('searchbox', { name: 'Cari wilayah' }).fill('jakarta');
  await expect(dialog.getByRole('button', { name: 'Jawa Barat', exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('address-dialog.png'), fullPage: true });
  await dialog.getByRole('button', { name: 'DKI Jakarta', exact: true }).click();
  await dialog.getByRole('button', { name: 'Jakarta Pusat', exact: true }).click();
  await dialog.getByRole('button', { name: 'Gambir', exact: true }).click();
  await dialog.getByRole('button', { name: 'Gambir', exact: true }).click();
  await page.getByLabel('Alamat lengkap').fill('Jalan Medan Merdeka 12');
  await page.locator('[formControlName="defaultPriceAmount"]').fill('150000');
  await expect(page.getByRole('button', { name: 'Provinsi', exact: true })).toContainText(
    'DKI Jakarta',
  );
  await page.screenshot({ path: info.outputPath('seller-address.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

const dailyAsset = {
  ...asset,
  name: 'Excavator Proyek',
  category: { ...category, name: 'Sewa peralatan', durationUnit: 'day' },
  defaultPriceAmount: 2000000,
  metadata: { imageUrl: '/images/marketplace/heavy-equipment-excavator.jpg' },
};

test('invalid requested quantity stays visible and cannot silently become a smaller booking', async ({
  page,
}, info) => {
  const multiAsset = { ...asset, totalQuantity: 2 };
  await fixtures(
    page,
    'BUYER',
    multiAsset,
    slots.map((slot) => ({ ...slot, totalQuantity: 2 })),
  );
  await page.goto(`/rentals/${asset.id}`);
  const quantity = page.getByLabel('Jumlah unit', { exact: true });
  await quantity.fill('99');
  await quantity.blur();
  await expect(quantity).toHaveValue('99');
  await expect(page.getByRole('alert').filter({ hasText: 'Stok produk ini 2 unit' })).toBeVisible();
  const bookingButtons = page.getByRole('button', { name: 'Periksa pesanan', exact: true });
  expect(await bookingButtons.count()).toBeGreaterThan(0);
  for (const button of await bookingButtons.all()) await expect(button).toBeDisabled();
  await quantity.fill('1.5');
  await expect(
    page.getByRole('alert').filter({ hasText: 'bilangan bulat mulai dari 1' }),
  ).toBeVisible();
  await quantity.fill('2');
  await expect(page.getByRole('alert').filter({ hasText: 'Stok produk ini' })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('quantity-correction.png'), fullPage: true });
});
const quarterlySlots = [
  {
    ...slots[0],
    startAt: '2099-10-14T04:00:00.000Z',
    endAt: '2099-12-31T12:00:00.000Z',
    priceAmount: 2000000,
  },
];

for (const surface of ['workspace', 'detail']) {
  test(`seller opens October-December at a daily rate from ${surface}`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await fixtures(page, 'VENDOR', dailyAsset, []);
    let saved: Record<string, unknown> | undefined;
    await page.route(`**/api/v1/assets/${asset.id}/availabilities`, async (route) => {
      if (route.request().method() !== 'POST') {
        await route.fallback();
        return;
      }
      saved = route.request().postDataJSON();
      await route.fulfill({
        status: 201,
        json: { success: true, data: { id: 'saved-availability', assetId: asset.id, ...saved } },
      });
    });
    await page.goto(surface === 'workspace' ? '/assets' : `/assets/${asset.id}?tab=availability`);
    if (surface === 'workspace') await page.getByRole('tab', { name: /^Jadwal/ }).click();
    await page.getByRole('button', { name: 'Tambah jadwal', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Tambah jadwal' });
    await expect(dialog.getByLabel('Tarif per hari')).toHaveValue('2000000');
    await fillDateTime(dialog, 'Tersedia mulai', '2099-10-14T11:15');
    await fillDateTime(dialog, 'Tersedia sampai', '2099-12-31T19:45');
    await dialog.getByLabel('Batasi jam pemakaian').check();
    await expect(dialog.getByLabel('Jam buka', { exact: true })).toHaveValue('09:00');
    await expect(dialog.getByLabel('Jam tutup', { exact: true })).toHaveValue('17:00');
    await dialog.getByLabel('Tersedia mulai', { exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`seller-${surface}-time-controls.png`) });
    const summary = dialog.getByRole('region', { name: 'Ringkasan ketersediaan' });
    await expect(summary).toContainText(/2[.,]000[.,]000\s*\/ hari/);
    await expect(summary).not.toContainText(/158[.,]000[.,]000|Unit tagihan|Estimasi nilai slot/);
    await summary.locator('.availability-unit-price').scrollIntoViewIfNeeded();
    await expect(summary.locator('.availability-unit-price')).toBeVisible();
    await page.screenshot({
      path: info.outputPath(`seller-${surface}-daily-rate.png`),
      fullPage: true,
    });
    const dialogBox = await dialog.boundingBox();
    expect(dialogBox!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await dialog.getByRole('button', { name: /Simpan jadwal|Tambah jadwal/ }).click();
    await expect(dialog).toBeHidden();
    expect(saved).toMatchObject({
      operatingHours: {
        timeZone: 'Asia/Jakarta',
        daysOfWeek: [1, 2, 3, 4, 5],
        opensAt: '09:00',
        closesAt: '17:00',
      },
      priceAmount: 2000000,
      status: 'AVAILABLE',
      startAt: '2099-10-14T04:15:00.000Z',
      endAt: '2099-12-31T12:45:00.000Z',
    });
    expect(errors).toEqual([]);
  });
}

test('buyer pays for three selected days rather than the entire October-December window', async ({
  page,
}, info) => {
  await fixtures(page, 'BUYER', dailyAsset, quarterlySlots);
  await page.goto('/rentals/' + asset.id);
  const price = page.locator('[aria-label="Rincian harga booking"]');
  await expect(price).toContainText(/1 hari/);
  await expect(page.locator('.order-total')).toContainText(/2[.,]000[.,]000/);
  const calendar = page.getByRole('region', { name: 'Kalender ketersediaan' });
  await calendar.getByRole('button', { name: 'Bulan berikutnya' }).click();
  await calendar.getByRole('button', { name: /10 November 2099, tersedia/ }).click();
  await calendar.getByRole('button', { name: /13 November 2099, tersedia/ }).click();
  await expect(price).toContainText(/3 hari/);
  await expect(page.locator('.order-total')).toContainText(/6[.,]000[.,]000/);
  await expect(page.locator('.availability-panel')).toContainText(/31 Des 2099/);
  await page.locator('.order-total').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('buyer-three-days.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('buyer selects a subrange through the availability calendar', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await fixtures(page, 'BUYER');
  await page.goto('/rentals/' + asset.id);
  const calendar = page.getByRole('region', { name: 'Kalender ketersediaan' });
  await expect(calendar).toBeVisible();
  await calendar.getByRole('button', { name: /11 .*2099, tersedia/ }).click();
  await calendar.getByRole('button', { name: /12 .*2099, tersedia/ }).click();
  await expect(page.getByLabel('Mulai sewa', { exact: true })).toHaveValue('11/08/2099');
  await expect(page.getByLabel('Selesai sewa', { exact: true })).toHaveValue('12/08/2099');
  await page.getByLabel('Jam Mulai sewa', { exact: true }).selectOption('10');
  await page.getByLabel('Menit Mulai sewa', { exact: true }).selectOption('17');
  await expect(page.getByLabel('Menit Mulai sewa', { exact: true })).toHaveValue('17');
  const fields = page.locator('.booking-range-fields');
  await fields.scrollIntoViewIfNeeded();
  expect(await fields.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('buyer-time-controls.png') });
  await page.screenshot({ path: info.outputPath('buyer-calendar.png'), fullPage: true });
  await calendar.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('buyer-calendar-viewport.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('buyer cannot bypass unavailable dates through the lower date controls', async ({
  page,
}, info) => {
  await fixtures(page, 'BUYER');
  await page.goto('/rentals/' + asset.id);
  const lower = page.getByLabel('Mulai sewa', { exact: true });
  await expect(lower).toHaveAttribute('readonly', '');
  await expect(page.locator('.booking-range-fields input[type="date"]')).toHaveCount(0);
  await lower.click();
  const calendar = page.getByRole('region', { name: 'Kalender ketersediaan' });
  await expect(calendar.getByRole('button', { name: 'Mulai sewa', exact: true })).toBeFocused();
  const blocked = calendar.locator('button[data-date="2099-08-15"]');
  await expect(blocked).toBeDisabled();
  const before = await lower.inputValue();
  await blocked.evaluate((button: HTMLButtonElement) => button.click());
  await expect(lower).toHaveValue(before);
  await page.locator('.booking-range-fields').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath('one-calendar-date-controls.png'),
    fullPage: true,
  });
});

test('buyer sees an expired period explanation and cannot submit a booking', async ({
  page,
}, info) => {
  await fixtures(page, 'BUYER', asset, [
    { ...slots[0], startAt: '2020-10-19T03:10:00Z', endAt: '2020-10-19T03:15:00Z' },
  ]);
  await page.goto('/rentals/' + asset.id);
  await expect(page.locator('.booking-unavailable')).toContainText('telah berakhir');
  await expect(page.locator('.booking-range-fields')).toHaveCount(0);
  await expect(page.locator('form button.submit-button')).toBeDisabled();
  await page.screenshot({ path: info.outputPath('expired-period-explained.png'), fullPage: true });
});

test('buyer can select a five-minute window but not hours or minutes outside it', async ({
  page,
}, info) => {
  await fixtures(page, 'BUYER', asset, [
    { ...slots[0], startAt: '2099-08-10T02:10:00Z', endAt: '2099-08-10T02:15:00Z' },
  ]);
  await page.goto('/rentals/' + asset.id);
  await expect(page.locator('.booking-unavailable')).toHaveCount(0);
  const hours = page.getByLabel('Jam Mulai sewa', { exact: true });
  const minutes = page.getByLabel('Menit Mulai sewa', { exact: true });
  await expect(hours.locator('option[value="10"]')).toHaveJSProperty('disabled', true);
  await expect(minutes.locator('option[value="09"]')).toHaveJSProperty('disabled', true);
  await expect(minutes.locator('option[value="15"]')).toHaveJSProperty('disabled', true);
  await minutes.selectOption('12');
  await expect(page.locator('form button.submit-button')).toBeEnabled();
  await page.locator('.booking-range-fields').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('five-minute-availability.png'), fullPage: true });
});

test('buyer distinguishes booked days and is limited to seller operating hours', async ({
  page,
}, info) => {
  const hours = {
    timeZone: 'Asia/Jakarta',
    daysOfWeek: [1, 2, 3, 4, 5],
    opensAt: '09:00',
    closesAt: '17:00',
  };
  const openings = [
    {
      ...slots[0],
      startAt: '2099-10-14T00:00:00Z',
      endAt: '2099-10-20T12:00:00Z',
      operatingHours: hours,
    },
    {
      ...slots[0],
      id: 'reserved-slot',
      status: 'RESERVED',
      startAt: '2099-10-21T00:00:00Z',
      endAt: '2099-10-22T17:00:00Z',
    },
  ];
  await fixtures(page, 'BUYER', asset, openings);
  await page.goto('/rentals/' + asset.id);
  const calendar = page.getByRole('region', { name: 'Kalender ketersediaan' });
  await expect(calendar.getByRole('button', { name: /21 Oktober 2099, dipesan/ })).toBeDisabled();
  await expect(
    calendar.getByRole('button', { name: /17 Oktober 2099, tidak tersedia/ }),
  ).toBeDisabled();
  await calendar.getByRole('button', { name: /15 Oktober 2099, tersedia/ }).click();
  await expect(calendar.getByRole('button', { name: /15 Oktober 2099, tersedia/ })).toHaveCSS(
    'background-color',
    'rgb(48, 94, 99)',
  );
  await expect(page.getByLabel('Jam Mulai sewa', { exact: true })).toHaveValue('09');
  await expect(
    page.getByLabel('Jam Mulai sewa', { exact: true }).locator('option[value="08"]'),
  ).toHaveJSProperty('disabled', true);
  await expect(
    page.getByLabel('Jam Selesai sewa', { exact: true }).locator('option[value="18"]'),
  ).toHaveJSProperty('disabled', true);
  await page.getByLabel('Jam Mulai sewa', { exact: true }).selectOption('10');
  await page.getByLabel('Menit Mulai sewa', { exact: true }).selectOption('15');
  await page.getByLabel('Jam Selesai sewa', { exact: true }).selectOption('12');
  await page.getByLabel('Menit Selesai sewa', { exact: true }).selectOption('15');
  await expect(page.locator('[aria-label="Rincian harga booking"]')).toContainText('2 jam');
  await calendar.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath('calendar-states-operating-hours.png'),
    fullPage: true,
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('transaction receipt uses the current brand and remains printable', async ({ page }, info) => {
  await fixtures(page, 'BUYER');
  await page.route('**/api/v1/payments/receipts/RENTAL_ORDER/receipt-fixture', (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          version: 1,
          receiptNumber: 'SIM-20991015-123456789012',
          issuedAt: '2099-10-15T02:00:00Z',
          issuer: { name: 'Imani Prima Marketplace', documentType: 'SIMULATED_PAYMENT_RECEIPT' },
          payment: {
            id: 'payment-fixture',
            status: 'SUCCEEDED',
            simulationMode: 'WALLET',
            amount: 300000,
            currency: 'IDR',
            paidAt: '2099-10-15T02:00:00Z',
          },
          transaction: {
            targetType: 'RENTAL_ORDER',
            targetId: 'receipt-fixture',
            orderType: 'DIRECT_RENTAL',
            title: asset.name,
            status: 'CONFIRMED',
            createdAt: '2099-10-15T01:00:00Z',
          },
          parties: {
            buyer: { id: 'buyer-fixture', name: 'Buyer QA', email: 'buyer@example.test' },
            seller: { id: asset.ownerId, name: 'Seller QA', email: 'seller@example.test' },
          },
          disclaimer: 'Pembayaran simulasi, bukan transaksi bank.',
        },
      },
    }),
  );
  await page.goto('/orders/rentals/receipt-fixture/receipt');
  await expect(page.getByRole('heading', { name: 'Bukti Transaksi', exact: true })).toBeVisible();
  await expect(page.locator('.issuer-logo')).toBeVisible();
  expect(
    await page
      .locator('.issuer-logo')
      .evaluate((image) => (image as HTMLImageElement).naturalWidth),
  ).toBeGreaterThan(0);
  expect(
    await page
      .locator('.receipt-header')
      .evaluate((element) => getComputedStyle(element).backgroundColor),
  ).toBe('rgba(0, 0, 0, 0)');
  await page.screenshot({ path: info.outputPath('receipt-current-brand.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.marketplace-header')).toBeHidden();
  await expect(page.locator('.receipt-toolbar')).toBeHidden();
  await expect(page.locator('.receipt-document')).toBeVisible();
  await page.screenshot({ path: info.outputPath('receipt-print.png'), fullPage: true });
});

test('seller acknowledges readiness and buyer sees the persisted confirmation after reopening', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const rentalId = 'rental-readiness-fixture';
  let current = {
    id: rentalId,
    buyerId: 'buyer-fixture',
    vendorId: asset.ownerId,
    assetId: asset.id,
    availabilityId: slots[0].id,
    status: 'CONFIRMED',
    priceAmount: 300000,
    currency: 'IDR',
    bookingStartAt: '2099-08-11T02:15:00Z',
    bookingEndAt: '2099-08-13T02:15:00Z',
    confirmedAt: '2026-10-14T02:00:00Z',
    createdAt: '2026-10-14T01:00:00Z',
    sellerAcknowledgedAt: null as string | null,
    sellerAcknowledgementNote: null as string | null,
    trackingMode: 'NONE' as const,
    asset,
    buyer: { id: 'buyer-fixture', name: 'Buyer QA' },
    vendor: { id: asset.ownerId, name: 'Seller QA' },
    timeline: [] as Record<string, unknown>[],
  };
  let failuresRemaining = 1;
  const orderRoutes = async () => {
    await page.route('**/api/v1/orders/me/workspace?*', async (route) => {
      const required = current.sellerAcknowledgedAt ? 0 : 1;
      const show =
        new URL(route.request().url()).searchParams.get('statusGroup') !== 'ACTION_REQUIRED' ||
        required > 0;
      await route.fulfill({
        json: {
          success: true,
          data: {
            ...paged(show ? [{ kind: 'RENTAL', rental: current }] : []),
            facets: { all: 1, actionRequired: required, inProgress: 1, completed: 0, cancelled: 0 },
          },
        },
      });
    });
    await page.route(`**/api/v1/rentals/${rentalId}**`, async (route) => {
      if (route.request().url().endsWith('/change-requests')) {
        await route.fulfill({ json: { success: true, data: { rental: current, items: [] } } });
        return;
      }
      if (route.request().url().endsWith('/acknowledge')) {
        if (failuresRemaining-- > 0) {
          await route.fulfill({
            status: 503,
            json: { success: false, message: 'Layanan sementara tidak tersedia. Coba lagi.' },
          });
          return;
        }
        current = {
          ...current,
          sellerAcknowledgedAt: '2026-10-14T03:00:00Z',
          sellerAcknowledgementNote: route.request().postDataJSON().note,
          timeline: [
            {
              id: 'timeline-ready',
              eventType: 'STATUS_CHANGED',
              targetType: 'RENTAL_ORDER',
              title: 'Seller mengonfirmasi kesiapan',
              occurredAt: '2026-10-14T03:00:00Z',
              createdAt: '2026-10-14T03:00:00Z',
            },
          ],
        };
      }
      await route.fulfill({ json: { success: true, data: current } });
    });
  };
  await fixtures(page, 'VENDOR');
  await orderRoutes();
  await page.goto('/orders');
  await page.getByRole('tab', { name: /Perlu tindakan/ }).click();
  await expect(page.getByRole('link', { name: 'Konfirmasi kesiapan', exact: true })).toHaveCSS(
    'color',
    'rgb(255, 255, 255)',
  );
  await page.getByRole('link', { name: 'Konfirmasi kesiapan', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/rentals/${rentalId}`));
  const note = page.getByLabel('Catatan untuk buyer');
  await note.fill('Operator dan alat siap di lokasi sesuai jadwal.');
  await page.screenshot({ path: info.outputPath('seller-readiness-action.png') });
  await page.getByRole('button', { name: 'Konfirmasi kesiapan', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Coba lagi');
  await expect(note).toHaveValue('Operator dan alat siap di lokasi sesuai jadwal.');
  await page.getByRole('button', { name: 'Konfirmasi kesiapan', exact: true }).click();
  await expect(page.locator('.readiness-confirmed')).toContainText('Operator dan alat siap');
  await expect(page.locator('.timeline-section')).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  );
  await expect(page.getByRole('button', { name: 'Tandai layanan selesai' })).toBeDisabled();
  await page.locator('.readiness-confirmed').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('seller-readiness.png'), fullPage: true });
  await page.unrouteAll({ behavior: 'wait' });
  await fixtures(page, 'BUYER');
  await orderRoutes();
  await page.goto(`/orders/rentals/${rentalId}`);
  await expect(page.getByRole('heading', { name: 'Seller siap melayani' })).toBeVisible();
  await expect(page.locator('.readiness-confirmed')).toContainText('Operator dan alat siap');
  await expect(page.getByRole('button', { name: 'Konfirmasi kesiapan' })).toHaveCount(0);
  await expect(page.locator('.summary-grid')).toContainText(/11 Agu 2099.*13 Agu 2099/s);
  await page.screenshot({ path: info.outputPath('buyer-readiness.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
