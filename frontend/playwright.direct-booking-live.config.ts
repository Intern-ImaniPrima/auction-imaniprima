import { defineConfig } from '@playwright/test';
import base from './playwright.setup-audit.config';

const servers = Array.isArray(base.webServer) ? base.webServer : [];

export default defineConfig({
  ...base,
  testMatch: 'direct-booking-live.spec.ts',
  testIgnore: [],
  outputDir: 'test-results/direct-booking-live',
  use: { ...base.use, actionTimeout: 10_000 },
  webServer: [
    {
      ...servers[0],
      env: {
        ...servers[0].env,
        E2E_DATABASE_SCHEMA: 'e2e_direct_booking_live',
        AUDIT_LOG_IN_TESTS_ENABLED: 'true',
      },
    },
    servers[1],
  ],
});
