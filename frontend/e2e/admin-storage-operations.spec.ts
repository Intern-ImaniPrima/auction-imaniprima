import { expect, Page, Route, test } from '@playwright/test';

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

function namespaceDiagnostics(namespace: 'fulfillment-evidence' | 'listings' | 'verifications') {
  const listings = namespace === 'listings';
  const fulfillmentEvidence = namespace === 'fulfillment-evidence';
  return {
    namespace,
    minimumOrphanAgeHours: listings ? 48 : fulfillmentEvidence ? 24 : 72,
    inventory: {
      available: true,
      objects: listings ? 8 : fulfillmentEvidence ? 4 : 3,
      bytes: listings ? 8192 : 4096,
    },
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
      'fulfillment-evidence': namespaceDiagnostics('fulfillment-evidence'),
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
  await page.getByRole('tab', { name: 'Penyimpanan', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Integritas penyimpanan' })).toBeVisible();
  await expect(page.getByText('Kesehatan storage')).toBeVisible();
  await expect(page.getByText('Perlu perhatian', { exact: true })).toBeVisible();
  await expect(page.getByText('File tanpa referensi sudah memenuhi syarat cleanup.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Media listing', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bersihkan file' })).toBeDisabled();
  await expectNoHorizontalOverflow(page);
  if (testInfo.project.name === 'mobile-chrome') {
    const historyTable = page.locator('.storage-history-table');
    await expect(historyTable.locator('td[data-label="Dijalankan oleh"]')).toBeVisible();
    expect(
      await historyTable.evaluate((table) => table.scrollWidth - table.clientWidth),
    ).toBeLessThanOrEqual(1);
  }

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('admin-storage-workspace.png'),
    fullPage: true,
  });

  await page.getByRole('tab', { name: 'Bukti pemenuhan' }).click();
  await expect(page.getByRole('heading', { name: 'Bukti pemenuhan', exact: true })).toBeVisible();
  await expect(page.getByLabel('Umur minimum file')).toHaveValue('24');
  await expectNoHorizontalOverflow(page);
  await page.getByRole('tab', { name: 'Media listing' }).click();

  await page.getByRole('button', { name: 'Jalankan dry-run' }).click();
  await expect(
    page.getByRole('heading', { name: '2 objek direncanakan untuk dihapus' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bersihkan file' })).toBeEnabled();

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

test('admin can recover storage diagnostics after a page reload', async ({ page }) => {
  let attempts = 0;
  await page.route('**/api/v1/admin/dashboard/operations/storage/cleanup-runs?**', (route) =>
    route.fulfill({ json: apiData(pageData([])) }),
  );
  await page.route(/\/api\/v1\/admin\/dashboard\/operations\/storage$/, (route) => {
    attempts += 1;
    return attempts === 1
      ? route.fulfill({ status: 503, json: { success: false, message: 'Unavailable' } })
      : route.fulfill({ json: apiData(diagnostics()) });
  });

  await loginAsAdmin(page);
  await page.getByRole('tab', { name: 'Penyimpanan', exact: true }).click();
  await expect(page.getByText('Status storage tidak dapat dimuat dari backend.')).toBeVisible();

  await page.reload();
  await page.getByRole('tab', { name: 'Penyimpanan', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Integritas penyimpanan' })).toBeVisible();
  await expect(page.getByText('Status storage tidak dapat dimuat dari backend.')).toHaveCount(0);
  expect(attempts).toBe(2);
  await expectNoHorizontalOverflow(page);
});

test('admin can recover cleanup history after a page reload', async ({ page }) => {
  let attempts = 0;
  await page.route('**/api/v1/admin/dashboard/operations/storage/cleanup-runs?**', (route) => {
    attempts += 1;
    return attempts === 1
      ? route.fulfill({ status: 503, json: { success: false, message: 'Unavailable' } })
      : route.fulfill({ json: apiData(pageData([cleanupRun()])) });
  });
  await page.route(/\/api\/v1\/admin\/dashboard\/operations\/storage$/, (route) =>
    route.fulfill({ json: apiData(diagnostics()) }),
  );

  await loginAsAdmin(page);
  await page.getByRole('tab', { name: 'Penyimpanan', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Integritas penyimpanan' })).toBeVisible();
  await expect(page.locator('.storage-history-table [role="alert"]')).toHaveText(
    'Riwayat cleanup tidak dapat dimuat. Coba perbarui.',
  );

  await page.reload();
  await page.getByRole('tab', { name: 'Penyimpanan', exact: true }).click();
  await expect(page.locator('.storage-history-table tbody tr').first()).toContainText('Pratinjau');
  await expect(page.getByText('Riwayat cleanup tidak dapat dimuat. Coba perbarui.')).toHaveCount(0);
  expect(attempts).toBe(2);
  await expectNoHorizontalOverflow(page);
});

test('latest history filter remains visible after an obsolete request fails', async ({ page }) => {
  let obsoleteRequest: Route | undefined;
  await page.route(/\/api\/v1\/admin\/dashboard\/operations\/storage$/, (route) =>
    route.fulfill({ json: apiData(diagnostics()) }),
  );
  await page.route('**/api/v1/admin/dashboard/operations/storage/cleanup-runs?**', (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get('mode') === 'DELETE' && !query.get('status')) {
      obsoleteRequest = route;
      return;
    }
    const runs =
      query.get('status') === 'FAILED'
        ? [cleanupRun({ mode: 'DELETE', status: 'FAILED', failureCode: 'LATEST_FILTER_RESULT' })]
        : [cleanupRun()];
    return route.fulfill({ json: apiData(pageData(runs)) });
  });

  await loginAsAdmin(page);
  await page.getByRole('tab', { name: 'Penyimpanan', exact: true }).click();
  const history = page.locator('.history-panel');
  await expect(history.locator('tbody tr').first()).toContainText('Pratinjau');
  await history.getByRole('combobox', { name: 'Mode', exact: true }).selectOption('DELETE');
  await expect.poll(() => Boolean(obsoleteRequest)).toBe(true);
  await history.getByRole('combobox', { name: 'Status', exact: true }).selectOption('FAILED');
  await expect(history.locator('tbody tr').first()).toContainText('LATEST_FILTER_RESULT');

  if (!obsoleteRequest) throw new Error('Expected a pending obsolete history request');
  await obsoleteRequest.abort();
  await expect(history.locator('[role="alert"]')).toHaveCount(0);
  await expect(history.locator('tbody tr')).toHaveCount(1);
  await expect(history.locator('tbody tr').first()).toContainText('Gagal');
  await expectNoHorizontalOverflow(page);
});

test('leaving a pending dry-run requires a new preview before cleanup', async ({ page }) => {
  let pendingPreview: Route | undefined;
  let previews = 0;
  let cleanupRequests = 0;
  await page.route(/\/api\/v1\/admin\/dashboard\/operations\/storage$/, (route) =>
    route.fulfill({ json: apiData(diagnostics()) }),
  );
  await page.route('**/api/v1/admin/dashboard/operations/storage/cleanup-runs?**', (route) =>
    route.fulfill({ json: apiData(pageData([])) }),
  );
  await page.route('**/api/v1/admin/dashboard/operations/storage/cleanup/dry-run', (route) => {
    previews += 1;
    if (previews === 1) {
      pendingPreview = route;
      return;
    }
    return route.fulfill({ status: 201, json: apiData(cleanupRun()) });
  });
  await page.route('**/api/v1/admin/dashboard/operations/storage/cleanup', (route) => {
    cleanupRequests += 1;
    return route.fulfill({ json: apiData(cleanupRun({ mode: 'DELETE' })) });
  });

  await loginAsAdmin(page);
  await page.getByRole('tab', { name: 'Penyimpanan', exact: true }).click();
  await page.getByRole('button', { name: 'Jalankan dry-run' }).click();
  await expect.poll(() => Boolean(pendingPreview)).toBe(true);
  await expect(page.getByRole('button', { name: 'Memeriksa...' })).toBeDisabled();
  await page.getByRole('tab', { name: 'Ringkasan', exact: true }).click();
  await page.getByRole('tab', { name: 'Penyimpanan', exact: true }).click();
  if (!pendingPreview) throw new Error('Expected a pending dry-run request');
  await pendingPreview.abort();

  await expect(page.getByRole('button', { name: 'Jalankan dry-run' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Bersihkan file' })).toBeDisabled();
  await expect(page.locator('.preview-result')).toHaveCount(0);
  await page.getByRole('button', { name: 'Jalankan dry-run' }).click();
  await expect(page.getByRole('button', { name: 'Bersihkan file' })).toBeEnabled();
  expect(previews).toBe(2);
  expect(cleanupRequests).toBe(0);
  await expectNoHorizontalOverflow(page);
});

test('manual cleanup retry keeps its payload and idempotency key after a network failure', async ({
  page,
}) => {
  const attempts: { key?: string; payload: unknown }[] = [];
  await page.route(/\/api\/v1\/admin\/dashboard\/operations\/storage$/, (route) =>
    route.fulfill({ json: apiData(diagnostics()) }),
  );
  await page.route('**/api/v1/admin/dashboard/operations/storage/cleanup-runs?**', (route) =>
    route.fulfill({ json: apiData(pageData([])) }),
  );
  await page.route('**/api/v1/admin/dashboard/operations/storage/cleanup/dry-run', (route) =>
    route.fulfill({ status: 201, json: apiData(cleanupRun()) }),
  );
  await page.route('**/api/v1/admin/dashboard/operations/storage/cleanup', (route) => {
    attempts.push({
      key: route.request().headers()['idempotency-key'],
      payload: route.request().postDataJSON(),
    });
    if (attempts.length === 1) return route.abort('failed');
    return route.fulfill({
      status: 201,
      json: apiData(
        cleanupRun({ mode: 'DELETE', result: cleanupResult({ attempted: 2, deleted: 2 }) }),
      ),
    });
  });

  await loginAsAdmin(page);
  await page.getByRole('tab', { name: 'Penyimpanan', exact: true }).click();
  await page.getByRole('button', { name: 'Jalankan dry-run' }).click();
  await page.getByRole('button', { name: 'Bersihkan file' }).click();
  await page.getByRole('button', { name: 'Ya, hapus file' }).click();
  await expect(
    page.getByText('Backend tidak dapat dijangkau. Periksa status API lalu coba lagi.'),
  ).toBeVisible();
  expect(attempts).toHaveLength(1);
  await expect(page.getByRole('button', { name: 'Bersihkan file' })).toBeEnabled();

  await page.getByRole('button', { name: 'Bersihkan file' }).click();
  await page.getByRole('button', { name: 'Ya, hapus file' }).click();
  await expect(page.getByText('Cleanup selesai. 2 objek dihapus, 0 gagal.')).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[0].key).toBeTruthy();
  expect(attempts[1]).toEqual(attempts[0]);
  await expect(page.getByRole('button', { name: 'Bersihkan file' })).toBeDisabled();
  await expectNoHorizontalOverflow(page);
});

test('a failed repeated dry-run cannot reuse an earlier cleanup preview', async ({ page }) => {
  let previewAttempts = 0;
  await page.route('**/api/v1/admin/dashboard/operations/storage/cleanup-runs?**', (route) =>
    route.fulfill({ json: apiData(pageData([])) }),
  );
  await page.route('**/api/v1/admin/dashboard/operations/storage/cleanup/dry-run', (route) => {
    previewAttempts += 1;
    return previewAttempts === 1
      ? route.fulfill({ status: 201, json: apiData(cleanupRun()) })
      : route.fulfill({ status: 503, json: { success: false, message: 'Unavailable' } });
  });
  await page.route(/\/api\/v1\/admin\/dashboard\/operations\/storage$/, (route) =>
    route.fulfill({ json: apiData(diagnostics()) }),
  );

  await loginAsAdmin(page);
  await page.getByRole('tab', { name: 'Penyimpanan', exact: true }).click();
  await page.getByRole('button', { name: 'Jalankan dry-run' }).click();
  await expect(page.getByRole('button', { name: 'Bersihkan file' })).toBeEnabled();

  await page.getByRole('button', { name: 'Jalankan dry-run' }).click();
  await expect(page.getByRole('button', { name: 'Bersihkan file' })).toBeDisabled();
  await expect(page.getByText('Pratinjau cleanup tidak dapat dijalankan.')).toBeVisible();
  await expect(page.getByRole('heading', { name: /objek direncanakan untuk dihapus/ })).toHaveCount(
    0,
  );
  expect(previewAttempts).toBe(2);
});

test('admin sees a clear result when cleanup only partially succeeds', async ({ page }) => {
  const runs: ReturnType<typeof cleanupRun>[] = [];
  await page.route('**/api/v1/admin/dashboard/operations/storage/cleanup-runs?**', (route) =>
    route.fulfill({ json: apiData(pageData(runs)) }),
  );
  await page.route(
    '**/api/v1/admin/dashboard/operations/storage/cleanup/dry-run',
    async (route) => {
      const preview = cleanupRun();
      runs.unshift(preview);
      await route.fulfill({ status: 201, json: apiData(preview) });
    },
  );
  await page.route('**/api/v1/admin/dashboard/operations/storage/cleanup', async (route) => {
    const partial = cleanupRun({
      id: '91000000-0000-4000-8000-000000000099',
      mode: 'DELETE',
      status: 'PARTIAL',
      result: cleanupResult({ attempted: 2, deleted: 1, failed: 1 }),
    });
    runs.unshift(partial);
    await route.fulfill({
      status: 201,
      headers: { 'Idempotency-Replayed': 'false' },
      json: apiData(partial),
    });
  });
  await page.route(/\/api\/v1\/admin\/dashboard\/operations\/storage$/, (route) =>
    route.fulfill({ json: apiData(diagnostics()) }),
  );

  await loginAsAdmin(page);
  await page.getByRole('tab', { name: 'Penyimpanan', exact: true }).click();
  await page.getByRole('button', { name: 'Jalankan dry-run' }).click();
  await page.getByRole('button', { name: 'Bersihkan file' }).click();
  await page.getByRole('button', { name: 'Ya, hapus file' }).click();

  await expect(page.getByText('Cleanup selesai. 1 objek dihapus, 1 gagal.')).toBeVisible();
  const partialRow = page.locator('.storage-history-table tbody tr').filter({
    hasText: 'Sebagian berhasil',
  });
  await expect(partialRow).toContainText('1 dihapus');
  await expect(partialRow).toContainText('1 gagal');
  await expect(page.getByRole('button', { name: 'Bersihkan file' })).toBeDisabled();
  await expectNoHorizontalOverflow(page);
});
