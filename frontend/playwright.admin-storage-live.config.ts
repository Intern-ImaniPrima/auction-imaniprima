import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';
import base from './playwright.setup-audit.config';

const servers = Array.isArray(base.webServer) ? base.webServer : [];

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
        E2E_DATABASE_SCHEMA: 'e2e_storage_live',
        STORAGE_PROVIDER: 'local',
        UPLOAD_ROOT: resolve(__dirname, '../backend/uploads/e2e-storage-live'),
      },
    },
    servers[1],
  ],
});
