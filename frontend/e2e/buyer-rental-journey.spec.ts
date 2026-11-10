import { expect, Page, test } from '@playwright/test';
import { fillDateTime } from './helpers/date-time';
import { logoutFromWorkspace } from './helpers/session-actions';

const PASSWORD = 'ImaniPrima@2026';
const PENDING_RENTAL_ID = '70000000-0000-4000-8000-000000000002';
const CANCELLED_RENTAL_ID = '70000000-0000-4000-8000-000000000099';
const JOURNEY_RENTAL_ID = '70000000-0000-4000-8000-000000000098';
const JOURNEY_ASSET_ID = '20000000-0000-4000-8000-000000000003';

function apiResponse(data: unknown) {
  return {
    success: true,
    message: 'E2E fixture retrieved successfully',
    data,
  };
}

function journeyRentalFixture() {
  return {
    id: JOURNEY_RENTAL_ID,
    buyerId: '10000000-0000-4000-8000-000000000002',
    vendorId: '10000000-0000-4000-8000-000000000004',
    assetId: JOURNEY_ASSET_ID,
    availabilityId: '30000000-0000-4000-8000-000000000003',
    bookingStartAt: '2099-07-22T01:00:00.000Z',
    bookingEndAt: '2099-07-22T03:00:00.000Z',
    unitPriceAmount: 600000,
    durationUnit: 'day',
    billableUnits: 1,
    priceAmount: 600000,
    currency: 'IDR',
    status: 'PENDING_PAYMENT',
    notes: 'Dokumen perlu ditangani dengan hati-hati.',
    paymentExpiresAt: '2099-07-21T05:00:00.000Z',
    confirmedAt: null,
    cancelledAt: null,
    completedAt: null,
    createdAt: '2026-07-21T03:30:00.000Z',
    updatedAt: '2026-07-21T04:00:00.000Z',
    vendor: {
      id: '10000000-0000-4000-8000-000000000004',
      name: 'Vendor Demo 2',
      email: 'vendor2@imaniprima.local',
      verificationStatus: 'VERIFIED',
    },
    asset: {
      id: JOURNEY_ASSET_ID,
      ownerId: '10000000-0000-4000-8000-000000000004',
      name: 'Priority Cargo Van Service',
      assetType: 'COURIER_SERVICE',
      status: 'ACTIVE',
      baseLocation: 'Jakarta Pusat',
      metadata: {
        imageUrl: '/images/marketplace/courier-service.jpg',
      },
    },
    availability: {
      id: '30000000-0000-4000-8000-000000000003',
      assetId: JOURNEY_ASSET_ID,
      status: 'RESERVED',
      startAt: '2099-07-22T01:00:00.000Z',
      endAt: '2099-07-22T03:00:00.000Z',
      priceAmount: 600000,
      currency: 'IDR',
    },
  };
}

function journeyWalletFixture() {
  return {
    id: '80000000-0000-4000-8000-000000000002',
    userId: '10000000-0000-4000-8000-000000000002',
    balance: 1400000,
    currency: 'IDR',
    createdAt: '2026-07-21T03:00:00.000Z',
    updatedAt: '2026-07-21T03:00:00.000Z',
  };
}

async function mockCheckoutData(
  page: Page,
  rentalId: string,
  status: 'PENDING_PAYMENT' | 'CANCELLED',
  buyerId: string,
): Promise<void> {
  const rental = {
    id: rentalId,
    buyerId,
    vendorId: '10000000-0000-4000-8000-000000000003',
    assetId: '20000000-0000-4000-8000-000000000001',
    availabilityId: '30000000-0000-4000-8000-000000000002',
    priceAmount: 450000,
    currency: 'IDR',
    status,
    notes: 'E2E direct rental fixture',
    paymentExpiresAt: '2099-07-21T05:00:00.000Z',
    confirmedAt: null,
    cancelledAt: status === 'CANCELLED' ? '2026-07-21T04:00:00.000Z' : null,
    completedAt: null,
    createdAt: '2026-07-21T03:30:00.000Z',
    updatedAt: '2026-07-21T04:00:00.000Z',
    vendor: {
      id: '10000000-0000-4000-8000-000000000003',
      name: 'Vendor Demo 1',
      email: 'vendor1@imaniprima.local',
      verificationStatus: 'VERIFIED',
    },
    asset: {
      id: '20000000-0000-4000-8000-000000000001',
      ownerId: '10000000-0000-4000-8000-000000000003',
      name: 'Secure Document Courier Fleet',
      assetType: 'COURIER_SERVICE',
      status: 'ACTIVE',
      baseLocation: 'Jakarta Selatan',
      metadata: {
        imageUrl: '/images/marketplace/secure-document-courier.jpg',
      },
    },
    availability: {
      id: '30000000-0000-4000-8000-000000000002',
      assetId: '20000000-0000-4000-8000-000000000001',
      status: status === 'CANCELLED' ? 'AVAILABLE' : 'RESERVED',
      startAt: '2099-07-22T01:00:00.000Z',
      endAt: '2099-07-22T03:00:00.000Z',
      priceAmount: 450000,
      currency: 'IDR',
    },
  };
  const wallet = {
    id: '80000000-0000-4000-8000-000000000001',
    userId: '10000000-0000-4000-8000-000000000001',
    balance: 1400000,
    currency: 'IDR',
    createdAt: '2026-07-21T03:00:00.000Z',
    updatedAt: '2026-07-21T03:00:00.000Z',
  };

  await page.route(`**/api/v1/rentals/${rentalId}`, (route) =>
    route.fulfill({ json: apiResponse(rental) }),
  );
  await page.route('**/api/v1/wallet/me', (route) => route.fulfill({ json: apiResponse(wallet) }));
}

async function login(page: Page, email: string): Promise<string> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');

  await form.getByLabel('Email').fill(email);
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/beranda$/);

  const userId = await page.evaluate(() => {
    const storedUser = localStorage.getItem('auction_session_user');
    return storedUser ? JSON.parse(storedUser).id : null;
  });
  if (!userId) throw new Error('Authenticated buyer session was not found.');
  return userId;
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(1);
}

async function capture(page: Page, path: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  await page.screenshot({ path, fullPage: true });
}

test('guest sees authentication before marketplace content', async ({ page }, testInfo) => {
  await page.goto('/');

  await expect(page).toHaveURL(/\/auth$/);
  await expect(page.getByRole('heading', { name: 'Masuk ke akun' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'PT Imani Prima' })).toBeVisible();
  await expect(
    page.getByRole('img', { name: 'Kapal kontainer bersandar di terminal pelabuhan' }),
  ).toBeVisible();
  await expect(page.locator('.brand-mark')).toHaveCount(0);
  if (!testInfo.project.name.includes('mobile')) {
    await expect(page.getByText('Sistem siap digunakan')).toBeVisible();
  }
  await expect(page.getByRole('tab', { name: 'Masuk', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('.sidebar')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('body')).toHaveCSS('font-family', /Hanken Grotesk/);
  expect(await page.evaluate(() => document.fonts.check('16px "Hanken Grotesk"'))).toBe(true);
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('authentication.png'));

  await page.getByRole('button', { name: 'Tampilkan kata sandi' }).click();
  await expect(page.locator('#login-password')).toHaveAttribute('type', 'text');
  await page.getByRole('tab', { name: 'Daftar akun' }).click();
  await expect(page.getByRole('heading', { name: 'Buat akun baru' })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Buyer/ })).toBeChecked();
  await expect(page.getByRole('radio', { name: /Seller/ })).not.toBeChecked();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('registration.png'));
});

test.describe('buyer rental journey', () => {
  test('buyer can browse a listing, inspect its schedule, and log out', async ({
    page,
  }, testInfo) => {
    await login(page, 'buyer2@imaniprima.local');
    await page.route(`**/api/v1/assets/${JOURNEY_ASSET_ID}`, async (route) => {
      const response = await route.fetch();
      const payload = (await response.json()) as { data: Record<string, unknown> };
      payload.data['media'] = [
        {
          id: '41000000-0000-4000-8000-000000000091',
          assetId: JOURNEY_ASSET_ID,
          url: '/images/marketplace/courier-service.jpg',
          originalName: 'courier-service.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 128,
          sortOrder: 0,
          createdAt: '2026-07-21T03:05:00.000Z',
        },
        {
          id: '41000000-0000-4000-8000-000000000092',
          assetId: JOURNEY_ASSET_ID,
          url: '/images/marketplace/secure-document-courier.jpg',
          originalName: 'secure-document-courier.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 142,
          sortOrder: 1,
          createdAt: '2026-07-21T03:06:00.000Z',
        },
      ];
      await route.fulfill({ response, json: payload });
    });

    // Buyers land on /beranda since the 2026-10-30 storefront; the catalog is one click away.
    await page.goto('/rentals');
    await expect(page.getByRole('heading', { name: 'Sewa langsung', level: 1 })).toBeVisible();
    await expect(page.getByLabel('Kategori').getByRole('button', { name: /Semua/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Venue Rental/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Heavy Equipment Rental/ })).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Logistics & Transportation Services/ }),
    ).toBeVisible();
    // One batch holds 12 listings, so the seeded catalog fits without loading more.
    await expect(page.locator('article.listing-card')).toHaveCount(12);
    await expect(page.locator('app-load-more')).toHaveCount(0);
    await expect(
      page.getByLabel('Katalog sewa').getByRole('link', { name: /Buat permintaan/ }),
    ).toHaveAttribute('href', '/buyer/requests/new');
    const listing = page
      .locator('article.listing-card')
      .filter({ hasText: 'Priority Cargo Van Service' });
    const excavatorListing = page
      .locator('article.listing-card')
      .filter({ hasText: 'Excavator 20 Ton Long Reach' });
    await expect(listing).toBeVisible();
    await expect(listing.locator('img')).toBeVisible();
    await expect(excavatorListing).toBeVisible();
    await expect(excavatorListing.locator('img')).toHaveAttribute(
      'src',
      /heavy-equipment-excavator\.jpg$/,
    );

    await page.getByRole('button', { name: /Heavy Equipment Rental/ }).click();
    if (testInfo.project.name.includes('mobile')) {
      await page.getByRole('button', { name: /^Filter/ }).click();
    }
    await expect(
      page.getByRole('heading', { name: 'Spesifikasi Heavy Equipment Rental' }),
    ).toBeVisible();
    const specificationFilter = page.getByLabel('Filter pencarian');
    await expect(specificationFilter.getByText('Equipment Type', { exact: true })).toBeVisible();
    await expect(specificationFilter.getByText('Max Load (tons)', { exact: true })).toBeVisible();
    await expect(page.locator('article.listing-card')).toHaveCount(3);

    await page.getByLabel('Kategori').getByRole('button', { name: /Semua/ }).click();
    await expect(page.locator('article.listing-card')).toHaveCount(12);
    await expectNoHorizontalOverflow(page);
    await capture(page, testInfo.outputPath('rental-catalog.png'));

    await listing.getByRole('link', { name: 'Priority Cargo Van Service' }).click();
    await expect(
      page.getByRole('heading', { name: 'Priority Cargo Van Service', exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Tarif mulai', { exact: true })).toBeVisible();
    await expect(page.getByText('1 jadwal tersedia', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Ringkasan layanan' })).toBeVisible();
    await page.getByRole('tab', { name: 'Spesifikasi' }).click();
    await expect(page.getByRole('heading', { name: 'Spesifikasi layanan' })).toBeVisible();
    await expect(page.getByText('Service Type', { exact: true })).toBeVisible();
    await expect(page.getByText('Cargo transport', { exact: true })).toBeVisible();
    await expect(page.getByText('Load Capacity', { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'Ketentuan' }).click();
    await expect(page.getByRole('heading', { name: 'Ketentuan pemesanan' })).toBeVisible();
    await expect(
      page.getByText('Buyer memastikan akses bongkar muat tersedia pada waktu yang dipesan.'),
    ).toBeVisible();
    await expect(page.getByText('Ketentuan platform', { exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Ulasan' })).toHaveCount(0);
    await page.getByRole('tab', { name: 'Spesifikasi' }).click();
    await expect(page.getByRole('heading', { name: 'Jadwal tersedia' })).toBeVisible();
    await expect(page.getByLabel('Mulai sewa', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Selesai sewa', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Rincian harga booking')).toContainText('Durasi tertagih');
    await expect(page.locator('form button.submit-button')).toBeEnabled();
    const mainImage = page.getByRole('img', {
      name: 'Priority Cargo Van Service',
      exact: true,
    });
    await expect(mainImage).toHaveAttribute('src', /courier-service\.jpg$/);
    await expect(page.getByText('1 / 2', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Tampilkan foto 2' }).click();
    await expect(mainImage).toHaveAttribute('src', /secure-document-courier\.jpg$/);
    await expect(page.getByText('2 / 2', { exact: true })).toBeVisible();
    await page.getByTitle('Foto sebelumnya').click();
    await expect(page.getByText('1 / 2', { exact: true })).toBeVisible();
    await page.getByLabel('Catatan untuk seller').fill('x');
    await page.getByLabel('Catatan untuk seller').press('Tab');
    await expect(page.getByText('Catatan minimal 2 karakter jika diisi.')).toBeVisible();
    await expect(page.locator('form button.submit-button')).toBeDisabled();
    await page.getByLabel('Catatan untuk seller').fill('Dokumen perlu ditangani dengan hati-hati.');
    await expect(page.locator('form button.submit-button')).toBeEnabled();
    await expectNoHorizontalOverflow(page);
    await capture(page, testInfo.outputPath('rental-detail.png'));

    await page.goto('/assets');
    await expect(page).toHaveURL(/\/access-denied/);

    await page.getByRole('link', { name: 'Kembali ke Beranda' }).click();
    await expect(page).toHaveURL(/\/beranda$/);
    await expect(page.locator('h1').first()).toBeVisible();
    await logoutFromWorkspace(page);
    await expect(page).toHaveURL(/\/auth$/);
    await expect(page.getByRole('heading', { name: 'Masuk ke akun' })).toBeVisible();
  });

  test('buyer can complete the direct booking journey', async ({ page }, testInfo) => {
    const wallet = journeyWalletFixture();
    let rentalStatus = 'PENDING_PAYMENT';
    let confirmedAt: string | null = null;

    const buyerId = await login(page, 'buyer2@imaniprima.local');
    const rental = { ...journeyRentalFixture(), buyerId };
    await page.route('**/api/v1/rentals', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }

      const payload = route.request().postDataJSON() as {
        availabilityId: string;
        startAt: string;
        endAt: string;
        notes: string;
      };
      expect(payload).toEqual({
        availabilityId: rental.availabilityId,
        startAt: expect.any(String),
        endAt: expect.any(String),
        notes: 'Dokumen perlu ditangani dengan hati-hati.',
      });
      expect(new Date(payload.endAt).getTime() - new Date(payload.startAt).getTime()).toBe(
        20 * 60 * 60 * 1000,
      );
      rental.bookingStartAt = payload.startAt;
      rental.bookingEndAt = payload.endAt;
      rental.availability = {
        ...rental.availability,
        startAt: payload.startAt,
        endAt: payload.endAt,
      };
      await route.fulfill({ status: 201, json: apiResponse(rental) });
    });
    await page.route(`**/api/v1/rentals/${JOURNEY_RENTAL_ID}`, (route) =>
      route.fulfill({
        json: apiResponse({
          ...rental,
          status: rentalStatus,
          confirmedAt,
        }),
      }),
    );
    await page.route('**/api/v1/wallet/me', (route) =>
      route.fulfill({ json: apiResponse(wallet) }),
    );
    await page.route('**/api/v1/payments', async (route) => {
      expect(route.request().postDataJSON()).toEqual({
        targetType: 'RENTAL_ORDER',
        targetId: JOURNEY_RENTAL_ID,
      });
      rentalStatus = 'CONFIRMED';
      confirmedAt = '2026-07-21T04:10:00.000Z';
      await route.fulfill({
        status: 201,
        json: apiResponse({
          id: 'a0000000-0000-4000-8000-000000000098',
          payerId: rental.buyerId,
          walletId: wallet.id,
          rentalOrderId: JOURNEY_RENTAL_ID,
          targetType: 'RENTAL_ORDER',
          amount: rental.priceAmount,
          currency: rental.currency,
          status: 'SUCCEEDED',
          paidAt: '2026-07-21T04:10:00.000Z',
          createdAt: '2026-07-21T04:10:00.000Z',
          updatedAt: '2026-07-21T04:10:00.000Z',
        }),
      });
    });

    await page.goto('/rentals');
    const listing = page
      .locator('article.listing-card')
      .filter({ hasText: 'Priority Cargo Van Service' });
    await listing.getByRole('link', { name: 'Priority Cargo Van Service' }).click();
    // Date, hour and minute are separate controls in WIB.
    const form = page.locator('body');
    // The calendar field shows a formatted date; its component holds the ISO day.
    const startDate = await form.getByLabel('Mulai sewa', { exact: true }).evaluate((input) =>
      (
        window as unknown as {
          ng: { getComponent(element: Element | null): { date(): string } };
        }
      ).ng
        .getComponent(input.closest('app-date-time-field'))
        .date(),
    );
    const startHour = await form.getByLabel('Jam Mulai sewa', { exact: true }).inputValue();
    const startMinute = await form.getByLabel('Menit Mulai sewa', { exact: true }).inputValue();
    const selectedStart = new Date(`${startDate}T${startHour}:${startMinute}:00+07:00`);
    const selectedEnd = new Date(selectedStart.getTime() + 20 * 60 * 60 * 1000);
    const wibEnd = new Date(selectedEnd.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 16);
    await fillDateTime(form, 'Selesai sewa', wibEnd);
    await expect(page.locator('.selected-summary')).toContainText('Rp600.000 per hari');
    await page.getByLabel('Catatan untuk seller').fill('Dokumen perlu ditangani dengan hati-hati.');
    await page.locator('form button.submit-button').click();

    await expect(page).toHaveURL(new RegExp(`/checkout/rentals/${JOURNEY_RENTAL_ID}$`));
    await expect(page.getByRole('heading', { name: 'Detail penggunaan' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Pembayaran', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Bayar sekarang' }).click();
    await page.getByRole('button', { name: 'Konfirmasi dan bayar' }).click();

    await expect(
      page.getByRole('heading', { name: 'Pesanan sewa berhasil, jadwal sudah dikunci.' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Buka pesanan' }).click();

    await expect(page).toHaveURL(
      new RegExp(`/orders/rentals/${JOURNEY_RENTAL_ID}\\?payment=success$`),
    );
    await expect(page.getByRole('heading', { name: 'Status pesanan' })).toBeVisible();
    await expect(
      page.getByText('Pembayaran berhasil. Booking Anda sudah dikonfirmasi.'),
    ).toBeVisible();
    await expect(page.locator('.order-status')).toHaveText('Dikonfirmasi');
    await expect(page.locator('.order-flow li.active')).toContainText('Pemenuhan');
    await expect(page.locator('.listing-snapshot')).toContainText('Vendor Demo 2');
    await expect(page.locator('.listing-snapshot')).toContainText('Seller terverifikasi');
    await expectNoHorizontalOverflow(page);
    await capture(page, testInfo.outputPath('rental-tracking-confirmed.png'));
  });

  test('buyer can review a pending rental and wallet before payment', async ({
    page,
  }, testInfo) => {
    const buyerId = await login(page, 'buyer1@imaniprima.local');
    await mockCheckoutData(page, PENDING_RENTAL_ID, 'PENDING_PAYMENT', buyerId);
    await page.goto(`/checkout/rentals/${PENDING_RENTAL_ID}`);

    await expect(page.getByRole('heading', { name: 'Selesaikan pembayaran' })).toBeVisible();
    await expect(page.getByText('Batas pembayaran')).toBeVisible();
    await expect(page.getByText('Saldo mencukupi')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bayar sekarang' })).toBeEnabled();
    await expect(page.locator('.simulation-note')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await capture(page, testInfo.outputPath('rental-checkout.png'));
  });

  test('buyer cannot pay a cancelled rental', async ({ page }) => {
    const buyerId = await login(page, 'buyer1@imaniprima.local');
    await mockCheckoutData(page, CANCELLED_RENTAL_ID, 'CANCELLED', buyerId);
    await page.goto(`/checkout/rentals/${CANCELLED_RENTAL_ID}`);

    await expect(page).toHaveURL(new RegExp(`/orders/rentals/${CANCELLED_RENTAL_ID}$`));
    await expect(page.getByRole('heading', { name: 'Status pesanan' })).toBeVisible();
    await expect(page.locator('.order-status')).toHaveText('Dibatalkan');
    await expect(page.getByText('Pesanan telah dibatalkan')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bayar sekarang' })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });
});
