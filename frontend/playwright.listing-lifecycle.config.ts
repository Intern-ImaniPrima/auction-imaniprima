import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';
import base from './playwright.setup-audit.config';

const servers = Array.isArray(base.webServer) ? base.webServer : [];

// Real API writes belong to their own schema and local upload directory.
export default defineConfig({
  ...base,
  testMatch: 'listing-publication-live.spec.ts',
  testIgnore: [],
  outputDir: 'test-results/listing-lifecycle',
  use: { ...base.use, actionTimeout: 10_000 },
  webServer: [
    {
      ...servers[0],
      env: {
        ...servers[0].env,
        E2E_DATABASE_SCHEMA: 'e2e_listing_lifecycle',
        STORAGE_PROVIDER: 'local',
        UPLOAD_ROOT: resolve(__dirname, '../backend/uploads/e2e-listing-lifecycle'),
        AUDIT_LOG_IN_TESTS_ENABLED: 'true',
      },
    },
    servers[1],
  ],
});
