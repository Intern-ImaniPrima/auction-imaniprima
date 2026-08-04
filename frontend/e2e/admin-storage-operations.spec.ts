import { expect, Page, test } from '@playwright/test';

const PASSWORD = 'ImaniPrima@2026';

function apiData<T>(data: T) {
  return { success: true, message: 'OK', data };
}

function pageData<T>(items: T[]) {
  return {
    items,
    meta: {
      page: 1,
      limit: 10,
      total: items.length,
      totalPages: items.length ? 1 : 0,
    },
  };
}

function cleanupResult(overrides: Record<string, number> = {}) {
  return {
    scanned: 8,
    eligible: 3,
    orphaned: 2,
    planned: 2,
    attempted: 0,
    deleted: 0,
    alreadyMissing: 0,
    failed: 0,
    deferred: 0,
    cutoff: '2026-08-03T02:00:00.000Z',
    ...overrides,
  };
}

function cleanupRun(overrides: Record<string, unknown> = {}) {
  return {
    id: '91000000-0000-4000-8000-000000000001',
    namespace: 'LISTINGS',
    mode: 'DRY_RUN',
    trigger: 'ADMIN',
    status: 'SUCCEEDED',
    actorId: '30000000-0000-4000-8000-000000000001',
    minimumAgeHours: 48,
    batchSize: 100,
    startedAt: '2026-08-04T02:00:00.000Z',
    completedAt: '2026-08-04T02:00:01.000Z',
    failureCode: null,
    lease: null,
    result: cleanupResult(),
    actor: {
      id: '30000000-0000-4000-8000-000000000001',
      name: 'Admin Demo 1',
      email: 'admin1@imaniprima.local',
    },
    ...overrides,
  };
}

function namespaceDiagnostics(namespace: 'listings' | 'verifications') {
  const listings = namespace === 'listings';
  return {
    namespace,
    minimumOrphanAgeHours: listings ? 48 : 72,
    inventory: { available: true, objects: listings ? 8 : 3, bytes: listings ? 8192 : 4096 },
    references: {
      databaseFields: listings ? 6 : 3,
      managedFields: listings ? 6 : 3,
      managedObjects: listings ? 6 : 3,
      duplicateManagedFields: 0,
      externalFields: 0,
      invalidFields: 0,
      missingObjects: 0,
    },
    orphaned: {
      objects: listings ? 2 : 0,
      bytes: listings ? 2048 : 0,
      eligibleObjects: listings ? 2 : 0,
      eligibleBytes: listings ? 2048 : 0,
    },
    cleanup: {
      status: 'SUCCEEDED',
      currentRunStartedAt: null,
      currentRunLeaseExpiresAt: null,
      lastRun: null,
    },
  };
}

function diagnostics() {
  return {
    generatedAt: '2026-08-04T02:05:00.000Z',
    provider: { name: 'local', status: 'ok', reason: null },
    status: 'WARNING',
    totals: {
      storedObjects: 11,
      storedBytes: 12_288,
      managedReferences: 9,
      externalReferences: 0,
      invalidReferences: 0,
      missingReferences: 0,
      orphanObjects: 2,
      eligibleOrphanObjects: 2,
    },
    namespaces: {
      listings: namespaceDiagnostics('listings'),
      verifications: namespaceDiagnostics('verifications'),
    },
    alerts: [
      {
        code: 'STORAGE_ELIGIBLE_ORPHANS',
        severity: 'WARNING',
        message: 'Eligible orphan objects found',
        namespace: 'listings',
        count: 2,
      },
    ],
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
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test('admin previews orphan files before confirmed storage cleanup', async ({ page }, testInfo) => {
  const runs = [
    cleanupRun({
      id: '91000000-0000-4000-8000-000000000000',
      mode: 'DELETE',
      startedAt: '2026-08-03T02:00:00.000Z',
      completedAt: '2026-08-03T02:00:02.000Z',
      result: cleanupResult({ attempted: 1, deleted: 1, planned: 1, orphaned: 1 }),
    }),
  ];
  let cleanupPayload: Record<string, unknown> | null = null;
  let idempotencyKey: string | null = null;

  await page.route('**/api/v1/admin/dashboard/operations/storage/cleanup-runs?**', (route) =>
    route.fulfill({ json: apiData(pageData(runs)) }),
  );
  await page.route(
    '**/api/v1/admin/dashboard/operations/storage/cleanup/dry-run',
    async (route) => {
      const preview = cleanupRun({ id: '91000000-0000-4000-8000-000000000002' });
      runs.unshift(preview);
      await route.fulfill({ status: 201, json: apiData(preview) });
    },
  );
  await page.route('**/api/v1/admin/dashboard/operations/storage/cleanup', async (route) => {
    cleanupPayload = route.request().postDataJSON() as Record<string, unknown>;
    idempotencyKey = route.request().headers()['idempotency-key'] ?? null;
    const completed = cleanupRun({
      id: '91000000-0000-4000-8000-000000000003',
      mode: 'DELETE',
      result: cleanupResult({ attempted: 2, deleted: 2 }),
    });
    runs.unshift(completed);
    await route.fulfill({
      status: 201,
      headers: { 'Idempotency-Replayed': 'false' },
      json: apiData(completed),
    });
  });
  await page.route(/\/api\/v1\/admin\/dashboard\/operations\/storage$/, (route) =>
    route.fulfill({ json: apiData(diagnostics()) }),
  );

  await loginAsAdmin(page);
  await page.getByRole('button', { name: 'Storage', exact: true }).click();

  await expect(page.getByText('Kesehatan storage')).toBeVisible();
  await expect(page.getByText('Perlu perhatian', { exact: true })).toBeVisible();
  await expect(page.getByText('File tanpa referensi sudah memenuhi syarat cleanup.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Media listing', exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.getByRole('button', { name: 'Jalankan dry-run' }).click();
  await expect(
    page.getByRole('heading', { name: '2 objek direncanakan untuk dihapus' }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Bersihkan file' }).click();
  await expect(page.getByRole('heading', { name: 'Hapus 2 file tanpa referensi?' })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('admin-storage-cleanup-confirmation.png'),
    fullPage: true,
  });

  await page.getByRole('button', { name: 'Ya, hapus file' }).click();
  await expect(page.getByText('Cleanup selesai. 2 objek dihapus, 0 gagal.')).toBeVisible();
  expect(cleanupPayload).toEqual({
    namespace: 'LISTINGS',
    minimumAgeHours: 48,
    batchSize: 100,
  });
  expect(idempotencyKey).toBeTruthy();
  expect(idempotencyKey?.length).toBeGreaterThan(20);
  await expectNoHorizontalOverflow(page);
});
