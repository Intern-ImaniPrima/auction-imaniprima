import { expect, Page, test } from '@playwright/test';

const PASSWORD = 'ImaniPrima@2026';

function apiData<T>(data: T) {
  return { success: true, message: 'OK', data };
}

function auditLog(overrides: Record<string, unknown> = {}) {
  return {
    id: '92000000-0000-4000-8000-000000000001',
    actorId: '30000000-0000-4000-8000-000000000001',
    actorRole: 'ADMIN',
    action: 'ORDER_COMPLETE',
    entityType: 'ORDER',
    entityId: '81000000-0000-4000-8000-000000000001',
    statusCode: 200,
    ipAddress: '127.0.0.1',
    userAgent: 'Chrome',
    metadata: {
      method: 'PATCH',
      path: '/api/v1/orders/81000000-0000-4000-8000-000000000001/complete',
      requestId: 'request-audit-1',
      responseMessage: 'Order completed',
      password: '[REDACTED]',
    },
    createdAt: '2026-08-04T03:15:00.000Z',
    actor: {
      id: '30000000-0000-4000-8000-000000000001',
      name: 'Admin Demo 1',
      email: 'admin1@imaniprima.local',
      verificationStatus: 'VERIFIED',
    },
    ...overrides,
  };
}

async function loginAsAdmin(page: Page): Promise<void> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill('admin1@imaniprima.local');
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const layout = await page.evaluate(() => {
    const viewportWidth = document.documentElement.clientWidth;
    const offenders = Array.from(document.querySelectorAll<HTMLElement>('*'))
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          element: `${element.tagName.toLowerCase()}.${element.className}`,
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          width: Math.round(rect.width),
        };
      })
      .filter((element) => element.right > viewportWidth + 1 || element.width > viewportWidth + 1)
      .slice(-12);

    return {
      overflow: document.documentElement.scrollWidth - viewportWidth,
      containers: [
        'app-admin-operations-page',
        '.page',
        '.audit-workspace',
        '.audit-workspace .table-wrap',
        '.audit-table',
      ].map((selector) => {
        const element = document.querySelector<HTMLElement>(selector);
        const rect = element?.getBoundingClientRect();
        return {
          selector,
          width: Math.round(rect?.width ?? 0),
          scrollWidth: element?.scrollWidth ?? 0,
          minWidth: element ? getComputedStyle(element).minWidth : '',
          overflowX: element ? getComputedStyle(element).overflowX : '',
        };
      }),
      offenders,
    };
  });

  expect(
    layout.overflow,
    JSON.stringify({ containers: layout.containers, offenders: layout.offenders }),
  ).toBeLessThanOrEqual(1);
}

test('admin filters activity and inspects sanitized audit metadata', async ({ page }, testInfo) => {
  const logs = [
    auditLog(),
    auditLog({
      id: '92000000-0000-4000-8000-000000000002',
      actorRole: 'VENDOR',
      action: 'ASSET_SUBMIT',
      entityType: 'ASSET',
      entityId: 'asset-2',
      createdAt: '2026-08-04T02:10:00.000Z',
      actor: {
        id: '20000000-0000-4000-8000-000000000001',
        name: 'Seller Demo 1',
        email: 'seller1@imaniprima.local',
        verificationStatus: 'VERIFIED',
      },
    }),
  ];
  let capturedAction: string | null = null;
  let capturedEntityType: string | null = null;

  await page.route('**/api/v1/audit-logs?**', async (route) => {
    const query = new URL(route.request().url()).searchParams;
    capturedAction = query.get('action');
    capturedEntityType = query.get('entityType');
    const items = logs.filter(
      (item) =>
        (!capturedAction || item.action === capturedAction) &&
        (!capturedEntityType || item.entityType === capturedEntityType),
    );

    await route.fulfill({
      json: apiData({
        items,
        meta: { page: 1, limit: 20, total: items.length, totalPages: items.length ? 1 : 0 },
      }),
    });
  });
  await page.route('**/api/v1/audit-logs/92000000-0000-4000-8000-000000000001', (route) =>
    route.fulfill({ json: apiData(logs[0]) }),
  );

  await loginAsAdmin(page);
  await page.getByRole('tab', { name: 'Aktivitas', exact: true }).click();
  // Page tabs are underline tabs since 2026-11-11: the active one is marked, not filled.
  await expect(page.getByRole('tab', { name: 'Aktivitas', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  await expect(page.getByRole('heading', { name: 'Riwayat aktivitas sistem' })).toBeVisible();
  await expect(page.getByText('Pesanan ditandai selesai', { exact: true })).toBeVisible();
  await expect(page.getByText('Produk diajukan untuk ditinjau', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('admin-activity-workspace.png'),
    fullPage: false,
  });

  await page.getByText('Filter lanjutan', { exact: true }).click();
  await page.getByLabel('Kode aktivitas').fill('order_complete');
  await page.getByLabel('Objek aktivitas').selectOption('ORDER');
  await page.getByRole('button', { name: 'Terapkan filter' }).click();

  expect(capturedAction).toBe('ORDER_COMPLETE');
  expect(capturedEntityType).toBe('ORDER');
  await expect(page.getByText('Pesanan ditandai selesai', { exact: true })).toBeVisible();
  await expect(page.getByText('Produk diajukan untuk ditinjau', { exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Periksa aktivitas ORDER_COMPLETE' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByText('Rincian teknis', { exact: true }).click();
  await expect(page.getByText('Konteks request')).toBeVisible();
  await expect(page.getByText('request-audit-1', { exact: true })).toBeVisible();
  await expect(page.getByText('[REDACTED]')).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('admin-audit-detail.png'),
    fullPage: true,
  });
});
