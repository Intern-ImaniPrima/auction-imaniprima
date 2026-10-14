import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { resolve, sep } from 'node:path';
import { expect, test } from '@playwright/test';
import type { PageResult, StorageCleanupRun, StorageDiagnostics } from '../src/app/core/models';
import { environment } from '../src/environments/environment.e2e';
import { assertStorageLiveDatabase, assertStorageLiveRoot } from './support/storage-live-isolation';

const API = environment.apiBaseUrl;
assertStorageLiveDatabase(process.env['E2E_DATABASE_URL']);
const STORAGE_ROOT = assertStorageLiveRoot(process.env['E2E_STORAGE_LIVE_ROOT']);
const REFERENCED_DOCUMENT = resolve(STORAGE_ROOT, 'verifications/seed-buyer2-company-document.pdf');

function isStorageResponse(url: string): boolean {
  return url === `${API}/admin/dashboard/operations/storage`;
}

test('admin reads isolated storage diagnostics and runs a non-destructive dry-run', async ({
  page,
}) => {
  const cleanupRequests: string[] = [];
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      request.url() === `${API}/admin/dashboard/operations/storage/cleanup`
    ) {
      cleanupRequests.push(request.url());
    }
  });

  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill('admin1@imaniprima.local');
  await form.getByLabel('Password').fill('ImaniPrima@2026');
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);

  const diagnosticsResponse = page.waitForResponse(
    (response) =>
      response.url() === `${API}/admin/dashboard/operations/storage` &&
      response.request().method() === 'GET',
  );
  await page.getByRole('tab', { name: 'Penyimpanan', exact: true }).click();
  const diagnostics = (await (await diagnosticsResponse).json()).data as StorageDiagnostics;

  expect(diagnostics.provider.name).toBe('local');
  expect(diagnostics.provider.status).toBe('ok');
  expect(diagnostics.namespaces.listings.inventory.available).toBe(true);
  await expect(page.getByRole('heading', { name: 'Integritas penyimpanan' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Media listing', exact: true })).toBeVisible();

  const previewResponse = page.waitForResponse(
    (response) =>
      response.url() === `${API}/admin/dashboard/operations/storage/cleanup/dry-run` &&
      response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Jalankan dry-run' }).click();
  const response = await previewResponse;
  expect(response.status()).toBe(201);
  const preview = (await response.json()).data as StorageCleanupRun;
  expect(preview.mode).toBe('DRY_RUN');
  expect(preview.namespace).toBe('LISTINGS');
  await expect(page.getByText(/Pratinjau selesai\./)).toBeVisible();
  await expect(page.locator('.storage-history-table tbody tr').first()).toContainText('Pratinjau');
  expect(cleanupRequests).toEqual([]);
});

test('real cleanup preserves referenced and recent files; replay cannot delete a new aged orphan', async ({
  page,
}, testInfo) => {
  const orphanPath = resolve(STORAGE_ROOT, 'verifications', `e2e-orphan-${randomUUID()}.pdf`);
  const recentPath = resolve(STORAGE_ROOT, 'verifications', `e2e-recent-${randomUUID()}.pdf`);
  const replayTrapPath = resolve(
    STORAGE_ROOT,
    'verifications',
    `e2e-replay-trap-${randomUUID()}.pdf`,
  );
  expect(orphanPath.startsWith(`${STORAGE_ROOT}${sep}`)).toBe(true);
  expect(recentPath.startsWith(`${STORAGE_ROOT}${sep}`)).toBe(true);
  expect(replayTrapPath.startsWith(`${STORAGE_ROOT}${sep}`)).toBe(true);
  expect(REFERENCED_DOCUMENT.startsWith(`${STORAGE_ROOT}${sep}`)).toBe(true);
  expect((await fs.realpath(resolve(STORAGE_ROOT, 'verifications'))).toLowerCase()).toBe(
    resolve(STORAGE_ROOT, 'verifications').toLowerCase(),
  );

  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill('admin1@imaniprima.local');
  await form.getByLabel('Password').fill('ImaniPrima@2026');
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);

  const initialResponse = page.waitForResponse(
    (response) => isStorageResponse(response.url()) && response.request().method() === 'GET',
  );
  await page.getByRole('tab', { name: 'Penyimpanan', exact: true }).click();
  const initialHttp = await initialResponse;
  const initial = (await initialHttp.json()).data as StorageDiagnostics;
  expect(initial.provider.name).toBe('local');
  expect(initial.provider.status).toBe('ok');
  expect(initial.namespaces.verifications.orphaned.objects).toBe(0);

  await page.getByRole('tab', { name: 'Dokumen verifikasi' }).click();
  await expect(
    page.getByRole('heading', { name: 'Dokumen verifikasi', exact: true }),
  ).toBeVisible();

  const referenceStats = await fs.stat(REFERENCED_DOCUMENT);
  const referenceBytes = await fs.readFile(REFERENCED_DOCUMENT);
  const recentBytes = Buffer.from('%PDF-1.4\nE2E recent orphan fixture\n');
  const replayTrapBytes = Buffer.from('%PDF-1.4\nE2E replay trap fixture\n');
  const aged = new Date(Date.now() - 72 * 60 * 60 * 1000);
  const historyUrl = `${API}/admin/dashboard/operations/storage/cleanup-runs?namespace=VERIFICATIONS&mode=DELETE&page=1&limit=20`;
  const baselineHistoryResponse = await page.request.get(historyUrl, {
    headers: { Authorization: initialHttp.request().headers()['authorization'] },
  });
  expect(baselineHistoryResponse.ok()).toBe(true);
  const baselineHistory = (await baselineHistoryResponse.json())
    .data as PageResult<StorageCleanupRun>;
  expect(initial.namespaces.verifications.references.managedObjects).toBeGreaterThan(0);

  try {
    await fs.utimes(REFERENCED_DOCUMENT, aged, aged);
    await fs.writeFile(orphanPath, Buffer.from('%PDF-1.4\nE2E orphan fixture\n'), { flag: 'wx' });
    await fs.utimes(orphanPath, aged, aged);
    await fs.writeFile(recentPath, recentBytes, { flag: 'wx' });

    const refreshedResponse = page.waitForResponse(
      (response) => isStorageResponse(response.url()) && response.request().method() === 'GET',
    );
    await page.reload();
    await page.getByRole('tab', { name: 'Penyimpanan', exact: true }).click();
    const refreshed = (await (await refreshedResponse).json()).data as StorageDiagnostics;
    expect(refreshed.namespaces.verifications.orphaned.objects).toBe(2);
    expect(refreshed.namespaces.verifications.orphaned.eligibleObjects).toBe(1);

    await page.getByRole('tab', { name: 'Dokumen verifikasi' }).click();
    await page.getByLabel('Umur minimum file').fill('24');
    await page.getByLabel('Batas per proses').fill('1');
    const previewResponse = page.waitForResponse(
      (response) =>
        response.url() === `${API}/admin/dashboard/operations/storage/cleanup/dry-run` &&
        response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Jalankan dry-run' }).click();
    const preview = (await (await previewResponse).json()).data as StorageCleanupRun;
    expect(preview.namespace).toBe('VERIFICATIONS');
    expect(preview.mode).toBe('DRY_RUN');
    expect(preview.result?.planned).toBe(1);
    expect(preview.result?.deleted).toBe(0);
    expect(await fs.readFile(orphanPath)).toBeTruthy();
    expect(await fs.readFile(REFERENCED_DOCUMENT)).toEqual(referenceBytes);
    expect(await fs.readFile(recentPath)).toEqual(recentBytes);

    await page.getByRole('button', { name: 'Bersihkan file' }).click();
    await expect(
      page.getByRole('heading', { name: 'Hapus 1 file tanpa referensi?' }),
    ).toBeVisible();

    const cleanupRequest = page.waitForRequest(
      (request) =>
        request.url() === `${API}/admin/dashboard/operations/storage/cleanup` &&
        request.method() === 'POST',
    );
    const cleanupResponse = page.waitForResponse(
      (response) =>
        response.url() === `${API}/admin/dashboard/operations/storage/cleanup` &&
        response.request().method() === 'POST',
    );
    const finalDiagnosticsResponse = page.waitForResponse(
      (response) => isStorageResponse(response.url()) && response.request().method() === 'GET',
    );
    await page.getByRole('button', { name: 'Ya, hapus file' }).click();
    const originalRequest = await cleanupRequest;
    const cleanupPayload = originalRequest.postDataJSON();
    const idempotencyKey = originalRequest.headers()['idempotency-key'];
    expect(cleanupPayload).toEqual({
      namespace: 'VERIFICATIONS',
      minimumAgeHours: 24,
      batchSize: 1,
    });
    expect(idempotencyKey).toBeTruthy();
    const cleanup = await cleanupResponse;
    expect(cleanup.status()).toBe(201);
    const run = (await cleanup.json()).data as StorageCleanupRun;
    expect(run.status).toBe('SUCCEEDED');
    expect(run.result?.planned).toBe(1);
    expect(run.result?.deleted).toBe(1);
    expect(run.result?.failed).toBe(0);
    const finalDiagnostics = (await (await finalDiagnosticsResponse).json())
      .data as StorageDiagnostics;
    expect(finalDiagnostics.namespaces.verifications.orphaned.objects).toBe(1);
    expect(finalDiagnostics.namespaces.verifications.orphaned.eligibleObjects).toBe(0);
    expect(finalDiagnostics.namespaces.verifications.references.missingObjects).toBe(0);

    await expect(page.getByText('Cleanup selesai. 1 objek dihapus, 0 gagal.')).toBeVisible();
    await expect(page.locator('.storage-history-table tbody tr').first()).toContainText('Hapus');
    await expect(fs.stat(orphanPath)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await fs.readFile(REFERENCED_DOCUMENT)).toEqual(referenceBytes);
    expect(await fs.readFile(recentPath)).toEqual(recentBytes);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    await page.screenshot({
      path: testInfo.outputPath('live-storage-cleanup.png'),
      fullPage: true,
    });

    await fs.writeFile(replayTrapPath, replayTrapBytes, { flag: 'wx' });
    await fs.utimes(replayTrapPath, aged, aged);

    const authorization = originalRequest.headers()['authorization'];
    expect(authorization).toMatch(/^Bearer /);
    const replay = await page.request.post(`${API}/admin/dashboard/operations/storage/cleanup`, {
      data: cleanupPayload,
      headers: {
        Authorization: authorization,
        'Idempotency-Key': idempotencyKey,
      },
    });
    expect(replay.status()).toBe(201);
    expect(replay.headers()['idempotency-replayed']).toBe('true');
    const replayedRun = (await replay.json()).data as StorageCleanupRun;
    expect(replayedRun.id).toBe(run.id);
    expect(replayedRun.result?.deleted).toBe(1);
    expect(await fs.readFile(replayTrapPath)).toEqual(replayTrapBytes);
    expect(await fs.readFile(recentPath)).toEqual(recentBytes);
    expect(await fs.readFile(REFERENCED_DOCUMENT)).toEqual(referenceBytes);

    const conflict = await page.request.post(`${API}/admin/dashboard/operations/storage/cleanup`, {
      data: { ...cleanupPayload, batchSize: 2 },
      headers: { Authorization: authorization, 'Idempotency-Key': idempotencyKey },
    });
    expect(conflict.status()).toBe(409);
    expect(await fs.readFile(replayTrapPath)).toEqual(replayTrapBytes);

    const history = await page.request.get(historyUrl, {
      headers: { Authorization: authorization },
    });
    expect(history.ok()).toBe(true);
    const historyData = (await history.json()).data as PageResult<StorageCleanupRun>;
    const deleteRuns = historyData.items.filter((item) => item.mode === 'DELETE');
    expect(deleteRuns.filter((item) => item.id === run.id)).toHaveLength(1);
    expect(historyData.meta.total).toBe(baselineHistory.meta.total + 1);
  } finally {
    await fs.rm(orphanPath, { force: true });
    await fs.rm(recentPath, { force: true });
    await fs.rm(replayTrapPath, { force: true });
    await fs.utimes(REFERENCED_DOCUMENT, referenceStats.atime, referenceStats.mtime);
  }
});
