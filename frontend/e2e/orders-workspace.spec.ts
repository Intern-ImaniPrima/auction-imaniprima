import { expect, Page, test } from '@playwright/test';

const ORDER_ID = '75000000-0000-4000-8000-000000000001';
const RENTAL_ID = '75000000-0000-4000-8000-000000000002';

type SessionRole = 'BUYER' | 'VENDOR';

function apiData<T>(data: T) {
  return { success: true, message: 'OK', data };
}

function pageResult(items: unknown[]) {
  return apiData({
    items,
    meta: { page: 1, limit: 50, total: items.length, totalPages: items.length ? 1 : 0 },
  });
}

function auctionOrder(buyerId: string, vendorId: string, status = 'CONFIRMED') {
  return {
    id: ORDER_ID,
    orderType: 'REVERSE_AUCTION',
    auctionId: 'auction-order-action-e2e',
    winningBidId: 'bid-order-action-e2e',
    buyerId,
    vendorId,
    amount: 725000,
    currency: 'IDR',
    status,
    confirmedAt: '2026-08-10T03:00:00.000Z',
    completedAt: status === 'COMPLETED' ? '2026-08-10T10:00:00.000Z' : null,
    createdAt: '2026-08-10T02:00:00.000Z',
    updatedAt: '2026-08-10T03:00:00.000Z',
    auction: {
      id: 'auction-order-action-e2e',
      title: 'Seller fulfillment fixture',
      auctionType: 'REVERSE',
      status: 'CLOSED',
      startAt: '2026-08-08T02:00:00.000Z',
      endAt: '2026-08-09T02:00:00.000Z',
    },
  };
}

function rentalOrder(buyerId: string, vendorId: string) {
  return {
    id: RENTAL_ID,
    buyerId,
    vendorId,
    assetId: 'asset-order-action-e2e',
    availabilityId: 'availability-order-action-e2e',
    priceAmount: 450000,
    currency: 'IDR',
    status: 'CONFIRMED',
    confirmedAt: '2026-08-10T03:00:00.000Z',
    createdAt: '2026-08-10T02:00:00.000Z',
    updatedAt: '2026-08-10T03:00:00.000Z',
    asset: {
      id: 'asset-order-action-e2e',
      ownerId: vendorId,
      name: 'Direct rental fulfillment fixture',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Jakarta',
    },
  };
}

async function useApiSession(page: Page, role: SessionRole, userId: string): Promise<void> {
  await page.addInitScript(
    ({ storedRole, storedUserId }) => {
      localStorage.setItem('auction_access_token', 'e2e-access-token');
      localStorage.setItem('auction_refresh_token', 'e2e-refresh-token');
      localStorage.setItem('auction_session_mode', 'api');
      localStorage.setItem(
        'auction_session_user',
        JSON.stringify({
          id: storedUserId,
          name: storedRole === 'BUYER' ? 'Buyer E2E' : 'Seller E2E',
          email: `${storedRole.toLowerCase()}@example.test`,
          verificationStatus: 'VERIFIED',
          status: 'ACTIVE',
          roles: [storedRole],
        }),
      );
    },
    { storedRole: role, storedUserId: userId },
  );
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test('seller completion requires an auditable note and sends it to the API', async ({
  page,
}, testInfo) => {
  const vendorId = 'seller-order-action-e2e';
  const buyerId = 'buyer-order-action-e2e';
  let currentOrder = auctionOrder(buyerId, vendorId);
  let submittedCompletion: { method: string; body: unknown } | null = null;

  await useApiSession(page, 'VENDOR', vendorId);
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (path === '/api/v1/health') {
      return route.fulfill({ json: apiData({ status: 'ok' }) });
    }
    if (path === '/api/v1/notifications/me') {
      return route.fulfill({ json: pageResult([]) });
    }
    if (path === '/api/v1/orders/me') {
      return route.fulfill({ json: pageResult([currentOrder]) });
    }
    if (path === '/api/v1/rentals/me') {
      return route.fulfill({ json: pageResult([rentalOrder(buyerId, vendorId)]) });
    }
    if (path === `/api/v1/orders/${ORDER_ID}/complete` && request.method() === 'PATCH') {
      submittedCompletion = { method: request.method(), body: request.postDataJSON() };
      currentOrder = auctionOrder(buyerId, vendorId, 'COMPLETED');
      return route.fulfill({ json: apiData(currentOrder) });
    }

    return route.fulfill({ status: 404, json: apiData(null) });
  });

  await page.goto('/orders');
  await expect(page.getByRole('heading', { name: 'Orders & Fulfillment' })).toBeVisible();

  const auctionPanel = page.locator('section.panel').filter({
    has: page.getByRole('heading', { name: 'Auction Orders' }),
  });
  const orderRow = auctionPanel
    .locator('tbody tr')
    .filter({ hasText: 'Seller fulfillment fixture' });
  const completeButton = orderRow.getByRole('button', { name: 'Complete', exact: true });
  await expect(completeButton).toBeEnabled();
  await completeButton.click();

  const dialog = page.getByRole('alertdialog', { name: 'Tandai pesanan selesai?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Ya, selesai' }).click();
  await expect(dialog.getByText('Catatan pemenuhan wajib diisi.')).toBeVisible();

  await dialog.getByLabel('Catatan pemenuhan').fill('Selesai');
  await dialog.getByRole('button', { name: 'Ya, selesai' }).click();
  await expect(dialog.getByText('Catatan minimal 10 karakter.')).toBeVisible();

  await dialog
    .getByLabel('Catatan pemenuhan')
    .fill('Layanan selesai sesuai ruang lingkup dan jadwal pesanan.');
  await expectNoHorizontalOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath('seller-completion-dialog.png'),
    fullPage: true,
  });
  await dialog.getByRole('button', { name: 'Ya, selesai' }).click();

  await expect(page.getByText('Auction order completed.')).toBeVisible();
  await expect(orderRow.locator('.status')).toHaveText('COMPLETED');
  expect(submittedCompletion).toEqual({
    method: 'PATCH',
    body: { completionNote: 'Layanan selesai sesuai ruang lingkup dan jadwal pesanan.' },
  });
  await expectNoHorizontalOverflow(page);
});

test('buyer cannot complete confirmed seller fulfillment', async ({ page }) => {
  const buyerId = 'buyer-order-action-e2e';
  const vendorId = 'seller-order-action-e2e';

  await useApiSession(page, 'BUYER', buyerId);
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;

    if (path === '/api/v1/health') {
      return route.fulfill({ json: apiData({ status: 'ok' }) });
    }
    if (path === '/api/v1/notifications/me') {
      return route.fulfill({ json: pageResult([]) });
    }
    if (path === '/api/v1/orders/me') {
      return route.fulfill({ json: pageResult([auctionOrder(buyerId, vendorId)]) });
    }
    if (path === '/api/v1/rentals/me') {
      return route.fulfill({ json: pageResult([rentalOrder(buyerId, vendorId)]) });
    }

    return route.fulfill({ status: 404, json: apiData(null) });
  });

  await page.goto('/orders');
  await expect(page.getByRole('heading', { name: 'Orders & Fulfillment' })).toBeVisible();

  const completeButtons = page.getByRole('button', { name: 'Complete', exact: true });
  await expect(completeButtons).toHaveCount(2);
  await expect(completeButtons.nth(0)).toBeDisabled();
  await expect(completeButtons.nth(1)).toBeDisabled();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});
