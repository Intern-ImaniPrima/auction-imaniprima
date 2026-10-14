import { defineConfig } from '@playwright/test';
import base from './playwright.setup-audit.config';
import {
  assertStorageLiveDatabase,
  assertStorageLiveRoot,
  STORAGE_LIVE_SCHEMA,
} from './e2e/support/storage-live-isolation';

const servers = Array.isArray(base.webServer) ? base.webServer : [];
const databaseUrl = assertStorageLiveDatabase(process.env['E2E_DATABASE_URL']);
const storageRoot = assertStorageLiveRoot(process.env['E2E_STORAGE_LIVE_ROOT']);

export default defineConfig({
  ...base,
  testMatch: 'admin-storage-live.spec.ts',
  testIgnore: [],
  outputDir: 'test-results/admin-storage-live',
  webServer: [
    {
      ...servers[0],
      env: {
        ...servers[0].env,
        E2E_DATABASE_URL: databaseUrl,
        E2E_DATABASE_SCHEMA: STORAGE_LIVE_SCHEMA,
        FRONTEND_BASE_URL: 'http://localhost:4400',
        CORS_ALLOWED_ORIGINS: 'http://localhost:4400',
        STORAGE_PROVIDER: 'local',
        UPLOAD_ROOT: storageRoot,
        VERIFICATION_DOCUMENT_ORPHAN_MIN_AGE_HOURS: '24',
      },
    },
    servers[1],
  ],
});
