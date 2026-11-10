import { expect, Page, test } from '@playwright/test';

const PASSWORD = 'ImaniPrima@2026';
const NOTIFICATION_ID = '90000000-0000-4000-8000-000000000091';
const RENTAL_ID = '70000000-0000-4000-8000-000000000091';

function apiData<T>(data: T) {
  return { success: true, message: 'OK', data };
}

async function login(page: Page): Promise<string> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill('buyer1@imaniprima.local');
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/beranda$/);

  return page.evaluate(() => {
    const storedUser = localStorage.getItem('auction_session_user');
    if (!storedUser) throw new Error('Authenticated session was not found.');
    return JSON.parse(storedUser).id;
  });
}

async function loginAsSeller(page: Page): Promise<string> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill('vendor1@imaniprima.local');
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/assets$/);

  return page.evaluate(() => {
    const storedUser = localStorage.getItem('auction_session_user');
    if (!storedUser) throw new Error('Authenticated seller session was not found.');
    return JSON.parse(storedUser).id;
  });
}

function rentalFixture(buyerId: string) {
  return {
    id: RENTAL_ID,
    buyerId,
    vendorId: '10000000-0000-4000-8000-000000000003',
    assetId: '20000000-0000-4000-8000-000000000001',
    availabilityId: '30000000-0000-4000-8000-000000000091',
    priceAmount: 450000,
    currency: 'IDR',
    status: 'CONFIRMED',
    notes: 'Dokumen perlu ditangani dengan hati-hati.',
    paymentExpiresAt: '2099-07-27T10:00:00.000Z',
    confirmedAt: '2026-07-27T08:05:00.000Z',
    cancelledAt: null,
    completedAt: null,
    createdAt: '2026-07-27T08:00:00.000Z',
    updatedAt: '2026-07-27T08:05:00.000Z',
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
    },
    availability: {
      id: '30000000-0000-4000-8000-000000000091',
      assetId: '20000000-0000-4000-8000-000000000001',
      status: 'RESERVED',
      startAt: '2099-07-28T01:00:00.000Z',
      endAt: '2099-07-28T03:00:00.000Z',
      priceAmount: 450000,
      currency: 'IDR',
    },
    timeline: [],
  };
}

test('opening a transaction notification marks it read and shows its rental detail', async ({
  page,
}) => {
  const buyerId = await login(page);
  const unreadNotification = {
    id: NOTIFICATION_ID,
    userId: buyerId,
    type: 'PAYMENT_SUCCEEDED',
    title: 'Pembayaran berhasil',
    message: 'Pembayaran rental berhasil dan pesanan sudah dikonfirmasi.',
    referenceType: 'RENTAL_ORDER',
    referenceId: RENTAL_ID,
    readAt: null,
    createdAt: '2026-07-27T08:05:00.000Z',
  };
  let markReadRequests = 0;

  await page.route('**/api/v1/notifications/me?*', (route) =>
    route.fulfill({
      json: apiData({
        items: [unreadNotification],
        meta: { page: 1, limit: 50, total: 1, totalPages: 1 },
      }),
    }),
  );
  await page.route(`**/api/v1/notifications/${NOTIFICATION_ID}/read`, async (route) => {
    markReadRequests += 1;
    expect(route.request().method()).toBe('PATCH');
    await route.fulfill({
      json: apiData({
        ...unreadNotification,
        readAt: '2026-07-27T08:06:00.000Z',
      }),
    });
  });
  await page.route(`**/api/v1/rentals/${RENTAL_ID}`, (route) =>
    route.fulfill({ json: apiData(rentalFixture(buyerId)) }),
  );

  await page.goto('/notifications');

  await expect(page.getByRole('heading', { name: 'Pusat Notifikasi' })).toBeVisible();
  const notification = page.locator('article.notification-item').filter({
    hasText: 'Pembayaran berhasil',
  });
  await expect(notification).toHaveClass(/unread/);
  await notification.getByRole('button', { name: 'Buka detail' }).click();

  await expect(page).toHaveURL(`/orders/rentals/${RENTAL_ID}`);
  await expect(page.getByRole('heading', { name: 'Status pesanan' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Secure Document Courier Fleet' })).toBeVisible();
  expect(markReadRequests).toBe(1);
});

test('seller notification workspace stays readable on desktop and mobile', async ({
  page,
}, testInfo) => {
  const sellerId = await loginAsSeller(page);
  const notifications = [
    {
      id: '90000000-0000-4000-8000-000000000092',
      userId: sellerId,
      type: 'RENTAL_CREATED',
      title: 'Pesanan sewa baru masuk',
      message:
        'Buyer memilih jadwal Ruang Meeting Cendana. Periksa detail pesanan sebelum menyiapkan layanan.',
      referenceType: 'RENTAL_ORDER',
      referenceId: RENTAL_ID,
      readAt: null,
      createdAt: '2026-09-21T08:05:00.000Z',
    },
    {
      id: '90000000-0000-4000-8000-000000000093',
      userId: sellerId,
      type: 'VERIFICATION_APPROVED',
      title: 'Verifikasi badan usaha disetujui',
      message: 'Dokumen KYB telah diperiksa dan akun Seller kini berstatus terverifikasi.',
      referenceType: 'VERIFICATION_REQUEST',
      referenceId: '80000000-0000-4000-8000-000000000091',
      readAt: '2026-09-21T07:30:00.000Z',
      createdAt: '2026-09-21T07:15:00.000Z',
    },
  ];

  await page.route('**/api/v1/notifications/me?*', (route) =>
    route.fulfill({
      json: apiData({
        items: notifications,
        meta: { page: 1, limit: 50, total: notifications.length, totalPages: 1 },
      }),
    }),
  );

  await page.goto('/notifications');

  await expect(page.getByRole('heading', { name: 'Pusat Notifikasi' })).toBeVisible();
  await expect(page.getByText('Pesanan sewa baru masuk')).toBeVisible();
  await expect(page.getByText('Verifikasi badan usaha disetujui')).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('seller-notifications.png'),
    fullPage: true,
  });
});
