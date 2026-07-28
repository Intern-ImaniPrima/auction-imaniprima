import { expect, Page, test } from '@playwright/test';

const PASSWORD = 'ImaniPrima@2026';
const PENDING_RENTAL_ID = '70000000-0000-4000-8000-000000000002';
const CANCELLED_RENTAL_ID = '70000000-0000-4000-8000-000000000099';
const JOURNEY_RENTAL_ID = '70000000-0000-4000-8000-000000000098';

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
    assetId: '20000000-0000-4000-8000-000000000003',
    availabilityId: '30000000-0000-4000-8000-000000000003',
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
      id: '20000000-0000-4000-8000-000000000003',
      ownerId: '10000000-0000-4000-8000-000000000004',
      name: 'Vendor 2 Priority Courier',
      assetType: 'COURIER_SERVICE',
      status: 'ACTIVE',
      baseLocation: 'Jakarta Pusat',
      metadata: {
        imageUrl: '/images/marketplace/courier-service.jpg',
      },
    },
    availability: {
      id: '30000000-0000-4000-8000-000000000003',
      assetId: '20000000-0000-4000-8000-000000000003',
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
): Promise<void> {
  const rental = {
    id: rentalId,
    buyerId: '10000000-0000-4000-8000-000000000001',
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

async function login(page: Page, email: string): Promise<void> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');

  await form.getByLabel('Email').fill(email);
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/rentals$/);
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
  await expect(page.locator('.sidebar')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('body')).toHaveCSS('font-family', /Plus Jakarta Sans Variable/);
  expect(await page.evaluate(() => document.fonts.check('16px "Plus Jakarta Sans Variable"'))).toBe(
    true,
  );
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('authentication.png'));
});

test.describe('buyer rental journey', () => {
  test('buyer can browse a listing, inspect its schedule, and log out', async ({
    page,
  }, testInfo) => {
    await login(page, 'buyer2@imaniprima.local');

    await expect(
      page.getByRole('heading', { name: 'Temukan layanan yang tersedia' }),
    ).toBeVisible();
    await expect(page.locator('article.listing-card')).toHaveCount(3);
    const listing = page
      .locator('article.listing-card')
      .filter({ hasText: 'Vendor 2 Priority Courier' });
    await expect(listing).toBeVisible();
    await expect(listing.locator('img')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await capture(page, testInfo.outputPath('rental-catalog.png'));

    await listing.getByRole('link', { name: 'Lihat detail' }).click();
    await expect(page.getByRole('heading', { name: 'Vendor 2 Priority Courier' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Spesifikasi layanan' })).toBeVisible();
    await expect(page.getByText('Kapasitas Dokumen Harian')).toBeVisible();
    await expect(page.getByText('Prioritas', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Jadwal tersedia' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Lanjutkan pemesanan' })).toBeEnabled();
    await page.getByLabel('Catatan untuk seller').fill('x');
    await page.getByLabel('Catatan untuk seller').press('Tab');
    await expect(page.getByText('Catatan minimal 2 karakter jika diisi.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Lanjutkan pemesanan' })).toBeDisabled();
    await page.getByLabel('Catatan untuk seller').fill('Dokumen perlu ditangani dengan hati-hati.');
    await expect(page.getByRole('button', { name: 'Lanjutkan pemesanan' })).toBeEnabled();
    await expectNoHorizontalOverflow(page);
    await capture(page, testInfo.outputPath('rental-detail.png'));

    await page.goto('/assets');
    await expect(page).toHaveURL(/\/access-denied/);

    await page.getByTitle('Keluar').click();
    await expect(page).toHaveURL(/\/auth$/);
    await expect(page.getByRole('heading', { name: 'Masuk ke akun' })).toBeVisible();
  });

  test('buyer can complete the direct booking journey', async ({ page }, testInfo) => {
    const rental = journeyRentalFixture();
    const wallet = journeyWalletFixture();

    await login(page, 'buyer2@imaniprima.local');
    await page.route('**/api/v1/rentals', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }

      expect(route.request().postDataJSON()).toEqual(
        expect.objectContaining({
          notes: 'Dokumen perlu ditangani dengan hati-hati.',
        }),
      );
      await route.fulfill({ status: 201, json: apiResponse(rental) });
    });
    await page.route(`**/api/v1/rentals/${JOURNEY_RENTAL_ID}`, (route) =>
      route.fulfill({ json: apiResponse(rental) }),
    );
    await page.route('**/api/v1/wallet/me', (route) =>
      route.fulfill({ json: apiResponse(wallet) }),
    );
    await page.route('**/api/v1/payments', async (route) => {
      expect(route.request().postDataJSON()).toEqual({
        targetType: 'RENTAL_ORDER',
        targetId: JOURNEY_RENTAL_ID,
      });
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

    const listing = page
      .locator('article.listing-card')
      .filter({ hasText: 'Vendor 2 Priority Courier' });
    await listing.getByRole('link', { name: 'Lihat detail' }).click();
    await page.getByLabel('Catatan untuk seller').fill('Dokumen perlu ditangani dengan hati-hati.');
    await page.getByRole('button', { name: 'Lanjutkan pemesanan' }).click();

    await expect(page).toHaveURL(new RegExp(`/checkout/rentals/${JOURNEY_RENTAL_ID}$`));
    await expect(page.getByRole('heading', { name: 'Selesaikan pembayaran' })).toBeVisible();
    await page.getByRole('button', { name: 'Bayar sekarang' }).click();

    await expect(
      page.getByRole('heading', { name: 'Pesanan sewa sudah dikonfirmasi' }),
    ).toBeVisible();
    await expect(page.locator('.flow-step.active')).toContainText('Dikonfirmasi');
    await expectNoHorizontalOverflow(page);
    await capture(page, testInfo.outputPath('rental-confirmed.png'));
  });

  test('buyer can review a pending rental and wallet before payment', async ({
    page,
  }, testInfo) => {
    await login(page, 'buyer1@imaniprima.local');
    await mockCheckoutData(page, PENDING_RENTAL_ID, 'PENDING_PAYMENT');
    await page.goto(`/checkout/rentals/${PENDING_RENTAL_ID}`);

    await expect(page.getByRole('heading', { name: 'Selesaikan pembayaran' })).toBeVisible();
    await expect(page.getByText('Batas pembayaran')).toBeVisible();
    await expect(page.getByText('Saldo mencukupi')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bayar sekarang' })).toBeEnabled();
    await expect(page.getByText('Transaksi ini hanya simulasi')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await capture(page, testInfo.outputPath('rental-checkout.png'));
  });

  test('buyer cannot pay a cancelled rental', async ({ page }) => {
    await login(page, 'buyer1@imaniprima.local');
    await mockCheckoutData(page, CANCELLED_RENTAL_ID, 'CANCELLED');
    await page.goto(`/checkout/rentals/${CANCELLED_RENTAL_ID}`);

    await expect(page.getByRole('heading', { name: 'Pesanan tidak dapat dibayar' })).toBeVisible();
    await expect(
      page.getByText('Pesanan sudah dibatalkan atau melewati batas waktu pembayaran.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bayar sekarang' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Cari jadwal lain' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
