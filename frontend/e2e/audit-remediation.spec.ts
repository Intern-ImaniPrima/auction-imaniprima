import { expect, Page, test } from '@playwright/test';

const empty = { items: [], meta: { page: 1, limit: 20, total: 0, totalPages: 0 } };
const browserErrors = new WeakMap<Page, string[]>();
test.afterEach(async ({ page }) => {
  expect(browserErrors.get(page) ?? [], 'Browser must not silently throw while rendering').toEqual(
    [],
  );
});
const policy = {
  paymentSimulationMode: 'MARK_AS_PAID',
  defaultCurrency: 'IDR',
  buyerKycRequired: false,
  sellerKybRequired: false,
};

async function mockSession(
  page: Page,
  role: 'BUYER' | 'ADMIN',
  dataFor: (url: URL) => unknown,
  mode = 'MARK_AS_PAID',
) {
  const errors: string[] = [];
  browserErrors.set(page, errors);
  page.on('pageerror', (error) => errors.push(error.message));
  const user = {
    id: 'audit-user',
    name: 'Pengguna Audit',
    email: 'audit@example.test',
    roles: [role],
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
    emailVerifiedAt: new Date().toISOString(),
  };
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/api/v1', '');
    if (path === '/payments/mark-as-paid') {
      await route.fulfill({
        status: 409,
        json: {
          success: false,
          message: 'Transaksi telah berubah. Muat ulang sebelum mencoba lagi.',
        },
      });
      return;
    }
    const data =
      path === '/auth/session'
        ? { user, tokens: { accessToken: 'nonsecret-audit-fixture', tokenType: 'Bearer' } }
        : path === '/users/me'
          ? user
          : ['/meta/booking-policy', '/marketplace-config'].includes(path)
            ? { ...policy, paymentSimulationMode: mode }
            : path === '/chat/unread-count'
              ? { unread: 0 }
              : path === '/wallet/me'
                ? { id: 'wallet', userId: user.id, balance: 0, currency: 'IDR' }
                : path === '/meta/maps/config'
                  ? { provider: 'osm', browserKey: null, searchEnabled: false }
                  : path === '/admin/dashboard/summary'
                    ? { orders: { auctionOrdersByStatus: {}, rentalOrdersByStatus: {} } }
                    : (dataFor(url) ?? empty);
    await route.fulfill({ json: { success: true, message: 'Synthetic QA fixture', data } });
  });
  await page.routeWebSocket(/\/socket\.io\//, (socket) => socket.close());
}

async function layout(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
}

test('Admin sees the deposit-inclusive amount and payment errors inside the open dialog', async ({
  page,
}, info) => {
  const order = {
    id: 'order-audit',
    buyerId: 'buyer',
    vendorId: 'seller',
    amount: 1000000,
    depositAmount: 200000,
    currency: 'IDR',
    status: 'PENDING_PAYMENT',
    createdAt: '2026-11-30T00:00:00Z',
    paymentExpiresAt: '2099-01-01T00:00:00Z',
    buyer: { name: 'Buyer Audit' },
    auction: { title: 'Sewa armada dengan deposit' },
  };
  await mockSession(page, 'ADMIN', (url) =>
    url.pathname === '/api/v1/orders'
      ? { ...empty, items: [order], meta: { ...empty.meta, total: 1, totalPages: 1 } }
      : undefined,
  );
  await page.goto('/admin?section=finance');
  await page.locator('.settlement-row').getByRole('button', { name: 'Tandai lunas' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('1.200.000');
  await dialog.getByRole('button', { name: 'Konfirmasi lunas' }).click();
  await expect(dialog.getByRole('alert')).toContainText(
    'Status transaksi atau mode pembayaran sudah berubah',
  );
  await expect(dialog).toBeVisible();
  await layout(page);
  await page.screenshot({ path: info.outputPath('payment-error.png'), fullPage: true });
});

test('Admin can navigate review pages without fetching the whole queue', async ({ page }, info) => {
  const requested: string[] = [];
  await mockSession(page, 'ADMIN', (url) => {
    if (url.pathname !== '/api/v1/assets') return undefined;
    requested.push(url.search);
    const n = Number(url.searchParams.get('page') || 1);
    return {
      items: [
        {
          id: `asset-${n}`,
          name: `Produk halaman ${n}`,
          ownerId: 'seller',
          assetType: 'OTHER',
          status: 'PENDING_APPROVAL',
          baseLocation: 'Jakarta',
          createdAt: '2026-11-30T00:00:00Z',
        },
      ],
      meta: {
        page: n,
        total: 41,
        limit: Number(url.searchParams.get('limit')),
        totalPages: Math.ceil(41 / Number(url.searchParams.get('limit'))),
      },
    };
  });
  await page.goto('/admin/listings');
  await expect(page.locator('.queue-name')).toHaveText('Produk halaman 1');
  await page.getByRole('button', { name: 'Halaman berikutnya' }).click();
  await expect(page.locator('.queue-name')).toHaveText('Produk halaman 2');
  expect(
    requested.filter((query) => new URLSearchParams(query).get('limit') === '20'),
  ).toHaveLength(2);
  await layout(page);
  await page.screenshot({ path: info.outputPath('review-page-two.png'), fullPage: true });
});

test('Buyer finance shows the global count and can open older payments', async ({ page }, info) => {
  await mockSession(page, 'BUYER', (url) => {
    if (url.pathname !== '/api/v1/payments/me') return undefined;
    const n = Number(url.searchParams.get('page') || 1);
    if (url.searchParams.has('status'))
      return { ...empty, meta: { ...empty.meta, total: 25, totalPages: 3 } };
    return {
      items: [
        {
          id: `payment-${n}`,
          targetType: 'RENTAL_ORDER',
          rentalOrderId: `history-${n}`,
          status: 'SUCCEEDED',
          amount: n * 100000,
          currency: 'IDR',
          createdAt: '2026-11-30T00:00:00Z',
        },
      ],
      meta: { page: n, limit: 10, total: 25, totalPages: 3 },
    };
  });
  await page.goto('/finance');
  await expect(page.getByText('25 transaksi', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Halaman berikutnya' }).click();
  await expect(page.getByText('Halaman 2 dari 3')).toBeVisible();
  await layout(page);
  await page.screenshot({ path: info.outputPath('finance-page-two.png'), fullPage: true });
});

test('Admin audit filters and detail remain usable after feature extraction', async ({
  page,
}, info) => {
  const requests: string[] = [];
  const row = {
    id: 'audit-entry',
    actorId: 'audit-user',
    actorRole: 'ADMIN',
    action: 'ORDER_COMPLETE',
    entityType: 'ORDER',
    entityId: 'order-audit',
    statusCode: 200,
    createdAt: '2026-12-01T00:00:00Z',
    metadata: { responseMessage: 'Layanan selesai', method: 'PATCH' },
    actor: { name: 'Admin Audit' },
  };
  await mockSession(page, 'ADMIN', (url) => {
    if (url.pathname === '/api/v1/audit-logs/audit-entry') return row;
    if (url.pathname !== '/api/v1/audit-logs') return undefined;
    requests.push(url.search);
    return { items: [row], meta: { ...empty.meta, total: 1, totalPages: 1 } };
  });
  await page.goto('/admin?section=activity');
  await expect(page.getByRole('heading', { name: 'Riwayat aktivitas sistem' })).toBeVisible();
  await layout(page);
  await page.screenshot({ path: info.outputPath('audit-workspace.png') });
  await page.getByLabel('Objek aktivitas').selectOption('ORDER');
  await page.getByRole('button', { name: 'Terapkan filter' }).click();
  await expect
    .poll(() => requests.some((q) => new URLSearchParams(q).get('entityType') === 'ORDER'))
    .toBe(true);
  await page.getByRole('button', { name: 'Periksa aktivitas ORDER_COMPLETE' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Admin Audit');
  await dialog.getByText('Rincian teknis', { exact: true }).click();
  await expect(dialog).toContainText('Layanan selesai');
  await layout(page);
  await page.screenshot({ path: info.outputPath('audit-detail.png') });
  await page.getByRole('button', { name: 'Tutup detail audit' }).click();
  await expect(dialog).toHaveCount(0);
});

test('group checkout updates its expired state without a reload', async ({ page }) => {
  const expires = new Date(Date.now() + 5000).toISOString();
  await mockSession(
    page,
    'BUYER',
    (url) =>
      url.pathname === '/api/v1/order-groups/audit-group'
        ? {
            id: 'audit-group',
            buyerId: 'audit-user',
            title: 'Alokasi audit',
            status: 'PENDING_PAYMENT',
            totalAmount: 100000,
            currency: 'IDR',
            paymentExpiresAt: expires,
            bookingStartAt: '2099-01-02T02:00:00Z',
            bookingEndAt: '2099-01-02T03:00:00Z',
            orders: [
              {
                id: 'share',
                vendor: { name: 'Seller Audit' },
                quantity: 1,
                amount: 100000,
                status: 'PENDING_PAYMENT',
                currency: 'IDR',
              },
            ],
          }
        : undefined,
    'WALLET',
  );
  await page.goto('/orders/groups/audit-group');
  await expect(page.getByText('Saldo kurang', { exact: false })).toBeVisible();
  await expect(page.getByText('Batas pembayaran sudah lewat.', { exact: false })).toBeVisible({
    timeout: 10000,
  });
  await expect(page.getByRole('button', { name: 'Bayar seluruh alokasi' })).toHaveCount(0);
});

test('Admin finance and order tables keep their responsive row layout', async ({ page }, info) => {
  const order = {
    id: 'table-order',
    buyerId: 'buyer',
    vendorId: 'seller',
    amount: 1000000,
    currency: 'IDR',
    status: 'CONFIRMED',
    createdAt: '2026-12-01T00:00:00Z',
    buyer: { name: 'Buyer Audit' },
    vendor: { name: 'Seller Audit' },
    auction: { title: 'Sewa armada untuk operasional' },
  };
  await mockSession(page, 'ADMIN', (url) => {
    const items =
      url.pathname === '/api/v1/orders'
        ? [order]
        : url.pathname === '/api/v1/payments'
          ? [
              {
                id: 'table-payment',
                targetType: 'AUCTION_ORDER',
                orderId: order.id,
                status: 'SUCCEEDED',
                amount: order.amount,
                currency: 'IDR',
                simulationMode: 'MARK_AS_PAID',
                createdAt: order.createdAt,
              },
            ]
          : null;
    return items ? { items, meta: { ...empty.meta, total: 1, totalPages: 1 } } : undefined;
  });
  for (const [section, selector] of [
    ['orders', '.market-table'],
    ['finance', '.payment-table'],
  ]) {
    await page.goto(`/admin?section=${section}`);
    const cell = page.locator(`${selector} tbody tr td`).first();
    await expect(cell).toBeVisible();
    await expect(cell).toHaveCSS(
      'display',
      info.project.name.includes('mobile') ? 'grid' : 'table-cell',
    );
    await cell.scrollIntoViewIfNeeded();
    await layout(page);
    await page.screenshot({ path: info.outputPath(`${section}-table.png`) });
  }
});

test('Admin storage keeps preview, confirmation and retry intent after extraction', async ({
  page,
}, info) => {
  const namespace = {
    minimumOrphanAgeHours: 48,
    inventory: { available: true, objects: 6, bytes: 4096 },
    references: {
      databaseFields: 4,
      managedFields: 4,
      managedObjects: 4,
      duplicateManagedFields: 0,
      externalFields: 0,
      invalidFields: 0,
      missingObjects: 0,
    },
    orphaned: { objects: 2, bytes: 1024, eligibleObjects: 2, eligibleBytes: 1024 },
    cleanup: {
      status: 'SUCCEEDED',
      currentRunStartedAt: null,
      currentRunLeaseExpiresAt: null,
      lastRun: null,
    },
  };
  const diagnostic = {
    generatedAt: '2026-12-01T00:00:00Z',
    provider: { name: 'local', status: 'ok', reason: null },
    status: 'WARNING',
    totals: {
      storedObjects: 18,
      storedBytes: 12288,
      managedReferences: 12,
      externalReferences: 0,
      invalidReferences: 0,
      missingReferences: 0,
      orphanObjects: 6,
      eligibleOrphanObjects: 6,
    },
    namespaces: {
      listings: { ...namespace, namespace: 'listings' },
      verifications: { ...namespace, namespace: 'verifications' },
      'fulfillment-evidence': { ...namespace, namespace: 'fulfillment-evidence' },
    },
    alerts: [],
  };
  const run = {
    id: 'fixture-run',
    namespace: 'LISTINGS',
    mode: 'DRY_RUN',
    trigger: 'ADMIN',
    status: 'SUCCEEDED',
    minimumAgeHours: 48,
    batchSize: 100,
    startedAt: '2026-12-01T00:00:00Z',
    completedAt: '2026-12-01T00:00:01Z',
    result: {
      planned: 2,
      scanned: 6,
      eligible: 2,
      orphaned: 2,
      attempted: 0,
      deleted: 0,
      alreadyMissing: 0,
      failed: 0,
      deferred: 0,
    },
  };
  const endpoint = '/api/v1/admin/dashboard/operations/storage';
  await mockSession(page, 'ADMIN', (url) =>
    url.pathname === endpoint
      ? diagnostic
      : url.pathname === `${endpoint}/cleanup/dry-run`
        ? run
        : undefined,
  );
  const keys: string[] = [];
  await page.route(`**${endpoint}/cleanup`, async (route) => {
    keys.push(route.request().headers()['idempotency-key']);
    await route.fulfill(
      keys.length === 1
        ? { status: 409, json: { success: false, message: 'Synthetic lease conflict' } }
        : {
            json: {
              success: true,
              data: { ...run, mode: 'DELETE', result: { ...run.result, deleted: 2 } },
            },
          },
    );
  });
  await page.goto('/admin?section=storage');
  const cleanup = page.getByRole('button', { name: 'Bersihkan file', exact: true });
  await expect(cleanup).toBeDisabled();
  await page.getByRole('button', { name: 'Periksa file', exact: true }).click();
  await expect(cleanup).toBeEnabled();
  await cleanup.click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Hapus 2 file');
  await layout(page);
  await page.screenshot({ path: info.outputPath('storage-confirmation.png') });
  await dialog.getByRole('button', { name: 'Ya, hapus file' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText('Cleanup untuk namespace ini sedang berjalan.', { exact: false }),
  ).toBeVisible();
  await cleanup.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Ya, hapus file' }).click();
  await expect(page.getByText('Cleanup selesai.', { exact: false })).toBeVisible();
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  await expect(cleanup).toBeDisabled();
  await page.getByRole('tab', { name: 'Dokumen verifikasi' }).click();
  await expect(page.getByRole('tab', { name: 'Dokumen verifikasi' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await layout(page);
});
