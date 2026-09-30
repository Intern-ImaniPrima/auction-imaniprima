import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';
import base from './playwright.setup-audit.config';

const servers = Array.isArray(base.webServer) ? base.webServer : [];

export default defineConfig({
  ...base,
  testMatch: 'category-onboarding-live.spec.ts',
  testIgnore: [],
  outputDir: 'test-results/category-onboarding-live',
  use: { ...base.use, actionTimeout: 12_000 },
  webServer: [
    {
      ...servers[0],
      env: {
        ...servers[0].env,
        E2E_DATABASE_SCHEMA: 'e2e_category_onboarding_live',
        STORAGE_PROVIDER: 'local',
        UPLOAD_ROOT: resolve(__dirname, '../backend/uploads/e2e-category-onboarding-live'),
        AUDIT_LOG_IN_TESTS_ENABLED: 'true',
      },
    },
    servers[1],
  ],
});
