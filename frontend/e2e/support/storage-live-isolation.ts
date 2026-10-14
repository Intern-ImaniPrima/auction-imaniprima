import { lstatSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

export const STORAGE_LIVE_SCHEMA = 'e2e_storage_live';
export const STORAGE_LIVE_PARENT = resolve(
  __dirname,
  '../../../backend/test-results/e2e-storage-live',
);

export function assertStorageLiveDatabase(value: string | undefined): string {
  if (!value)
    throw new Error('Live storage tests require an explicit disposable E2E_DATABASE_URL.');
  let target: URL;
  try {
    target = new URL(value);
  } catch {
    throw new Error('Live storage tests require a valid disposable database URL.');
  }
  if (
    !['postgres:', 'postgresql:'].includes(target.protocol) ||
    !['localhost', '127.0.0.1'].includes(target.hostname) ||
    target.port !== '5435' ||
    !/^\/auction_storage_e2e_[a-f0-9]{32}$/.test(target.pathname) ||
    [...target.searchParams.keys()].some((key) => key !== 'schema') ||
    target.searchParams.getAll('schema').length !== 1 ||
    target.searchParams.get('schema') !== STORAGE_LIVE_SCHEMA
  )
    throw new Error(
      'Live storage tests require their dedicated local disposable database and schema.',
    );
  return value;
}

export function assertStorageLiveRoot(value: string | undefined): string {
  if (!value) throw new Error('Live storage tests require an explicit E2E_STORAGE_LIVE_ROOT.');
  const root = resolve(value);
  if (!/^[a-f0-9]{32}$/.test(relative(STORAGE_LIVE_PARENT, root))) {
    throw new Error(
      'Live storage root must be a unique run directory under backend/test-results/e2e-storage-live.',
    );
  }
  const backendRoot = resolve(STORAGE_LIVE_PARENT, '../..');
  for (let directory = root; ; directory = dirname(directory)) {
    try {
      const entry = lstatSync(directory);
      if (entry.isSymbolicLink() || !entry.isDirectory()) {
        throw new Error('Live storage root must not contain symlinks or non-directory ancestors.');
      }
    } catch (error: unknown) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT'))
        throw error;
    }
    if (relative(backendRoot, directory) === '') break;
  }
  return root;
}
