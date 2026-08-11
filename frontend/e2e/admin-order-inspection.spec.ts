import { expect, Page, test } from '@playwright/test';

const AUCTION_ORDER_ID = '76000000-0000-4000-8000-000000000001';
const RENTAL_ORDER_ID = '76000000-0000-4000-8000-000000000002';

function apiData<T>(data: T) {
  return { success: true, message: 'OK', data };
}

function pageResult(items: unknown[]) {
  return apiData({
    items,
    meta: { page: 1, limit: 50, total: items.length, totalPages: items.length ? 1 : 0 },
  });
}

function auctionOrder(status = 'PENDING_PAYMENT') {
  return {
    id: AUCTION_ORDER_ID,
    orderType: 'REVERSE_AUCTION',
    auctionId: 'auction-admin-action-e2e',
    winningBidId: 'bid-admin-action-e2e',
    buyerId: 'buyer-admin-action-e2e',
    vendorId: 'seller-admin-action-e2e',
    amount: 875000,
    currency: 'IDR',
    status,
    paymentExpiresAt: '2099-08-12T10:00:00.000Z',
    cancelledAt: status === 'CANCELLED' ? '2026-08-11T10:00:00.000Z' : null,
    createdAt: '2026-08-11T02:00:00.000Z',
    updatedAt: '2026-08-11T03:00:00.000Z',
    auction: {
      id: 'auction-admin-action-e2e',
      title: 'Admin cancellation fixture',
      auctionType: 'REVERSE',
      status: 'CLOSED',
      startAt: '2026-08-09T02:00:00.000Z',
      endAt: '2026-08-10T02:00:00.000Z',
    },
    buyer: {
      id: 'buyer-admin-action-e2e',
      name: 'Buyer Operasional',
      email: 'buyer@example.test',
      verificationStatus: 'VERIFIED',
    },
    vendor: {
      id: 'seller-admin-action-e2e',
      name: 'Seller Operasional',
      email: 'seller@example.test',
      verificationStatus: 'VERIFIED',
    },
  };
}

function rentalOrder(status = 'CONFIRMED') {
  return {
    id: RENTAL_ORDER_ID,
    buyerId: 'buyer-admin-action-e2e',
    vendorId: 'seller-admin-action-e2e',
    assetId: 'asset-admin-action-e2e',
    availabilityId: 'availability-admin-action-e2e',
    priceAmount: 525000,
    currency: 'IDR',
    status,
    confirmedAt: '2026-08-11T03:00:00.000Z',
    completedAt: status === 'COMPLETED' ? '2026-08-11T10:00:00.000Z' : null,
    createdAt: '2026-08-11T02:00:00.000Z',
    updatedAt: '2026-08-11T03:00:00.000Z',
    buyer: {
      id: 'buyer-admin-action-e2e',
      name: 'Buyer Operasional',
      email: 'buyer@example.test',
      verificationStatus: 'VERIFIED',
    },
    vendor: {
      id: 'seller-admin-action-e2e',
      name: 'Seller Operasional',
      email: 'seller@example.test',
      verificationStatus: 'VERIFIED',
    },
    asset: {
      id: 'asset-admin-action-e2e',
      ownerId: 'seller-admin-action-e2e',
      name: 'Admin completion fixture',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Jakarta',
    },
  };
}

async function useAdminSession(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('auction_access_token', 'e2e-admin-access-token');
    localStorage.setItem('auction_refresh_token', 'e2e-admin-refresh-token');
    localStorage.setItem('auction_session_mode', 'api');
    localStorage.setItem(
      'auction_session_user',
      JSON.stringify({
        id: 'admin-order-action-e2e',
        name: 'Admin E2E',
        email: 'admin@example.test',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE',
        roles: ['ADMIN'],
      }),
    );
  });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test('admin cancellation and completion require audit notes', async ({ page }, testInfo) => {
  let currentAuction = auctionOrder();
  let currentRental = rentalOrder();
  let submittedCancellation: { method: string; body: unknown } | null = null;
  let submittedCompletion: { method: string; body: unknown } | null = null;

  await useAdminSession(page);
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (path === '/api/v1/health') {
      return route.fulfill({ json: apiData({ status: 'ok' }) });
    }
    if (path === '/api/v1/notifications/me') {
      return route.fulfill({ json: pageResult([]) });
    }
    if (path === '/api/v1/orders' && request.method() === 'GET') {
      return route.fulfill({ json: pageResult([currentAuction]) });
    }
    if (path === '/api/v1/rentals' && request.method() === 'GET') {
      return route.fulfill({ json: pageResult([currentRental]) });
    }
    if (path === `/api/v1/orders/${AUCTION_ORDER_ID}/cancel` && request.method() === 'PATCH') {
      submittedCancellation = { method: request.method(), body: request.postDataJSON() };
      currentAuction = auctionOrder('CANCELLED');
      return route.fulfill({ json: apiData(currentAuction) });
    }
    if (path === `/api/v1/rentals/${RENTAL_ORDER_ID}/complete` && request.method() === 'PATCH') {
      submittedCompletion = { method: request.method(), body: request.postDataJSON() };
      currentRental = rentalOrder('COMPLETED');
      return route.fulfill({ json: apiData(currentRental) });
    }

    return route.fulfill({ json: pageResult([]) });
  });

  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Pusat Operasional' })).toBeVisible();
  await page.getByRole('button', { name: 'Market', exact: true }).click();

  const auctionPanel = page.locator('article.panel').filter({
    has: page.getByRole('heading', { name: 'Auction Orders' }),
  });
  const auctionRow = auctionPanel
    .locator('tbody tr')
    .filter({ hasText: 'Admin cancellation fixture' });
  await auctionRow.getByRole('button', { name: 'Cancel', exact: true }).click();

  const cancellationDialog = page.getByRole('alertdialog', { name: 'Batalkan pesanan ini?' });
  await cancellationDialog.getByRole('button', { name: 'Ya, batalkan' }).click();
  await expect(cancellationDialog.getByText('Alasan pembatalan wajib diisi.')).toBeVisible();
  await cancellationDialog
    .getByLabel('Alasan pembatalan')
    .fill('Jadwal layanan tidak lagi tersedia untuk transaksi ini.');
  await expectNoHorizontalOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath('admin-cancellation-dialog.png'),
    fullPage: true,
  });
  await cancellationDialog.getByRole('button', { name: 'Ya, batalkan' }).click();

  await expect(
    page.getByText(`Order auction ${AUCTION_ORDER_ID} berhasil dibatalkan.`),
  ).toBeVisible();
  expect(submittedCancellation).toEqual({
    method: 'PATCH',
    body: { reason: 'Jadwal layanan tidak lagi tersedia untuk transaksi ini.' },
  });
  await expect(auctionRow.locator('.status')).toHaveText('CANCELLED');

  const rentalPanel = page.locator('article.panel').filter({
    has: page.getByRole('heading', { name: 'Direct Rentals' }),
  });
  const rentalRow = rentalPanel.locator('tbody tr').filter({ hasText: 'Admin completion fixture' });
  await rentalRow.getByRole('button', { name: 'Complete', exact: true }).click();

  const completionDialog = page.getByRole('alertdialog', { name: 'Tandai pesanan selesai?' });
  await completionDialog
    .getByLabel('Catatan pemenuhan')
    .fill('Admin telah memeriksa pemenuhan layanan dan bukti operasional.');
  await completionDialog.getByRole('button', { name: 'Ya, selesai' }).click();

  await expect(
    page.getByText(`Sewa langsung ${RENTAL_ORDER_ID} berhasil diselesaikan.`),
  ).toBeVisible();
  expect(submittedCompletion).toEqual({
    method: 'PATCH',
    body: { completionNote: 'Admin telah memeriksa pemenuhan layanan dan bukti operasional.' },
  });
  await expect(rentalRow.locator('.status')).toHaveText('COMPLETED');
  await expectNoHorizontalOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath('admin-actions-completed.png'),
    fullPage: true,
  });
});
