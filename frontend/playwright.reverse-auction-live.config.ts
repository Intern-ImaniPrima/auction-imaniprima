import { defineConfig } from '@playwright/test';
import base from './playwright.setup-audit.config';

const servers = Array.isArray(base.webServer) ? base.webServer : [];

export default defineConfig({
  ...base,
  testMatch: 'reverse-auction-live.spec.ts',
  testIgnore: [],
  outputDir: 'test-results/reverse-auction-live',
  use: { ...base.use, actionTimeout: 12_000 },
  webServer: [
    {
      ...servers[0],
      env: {
        ...servers[0].env,
        E2E_DATABASE_SCHEMA: 'e2e_reverse_auction_live',
        AUDIT_LOG_IN_TESTS_ENABLED: 'true',
      },
    },
    servers[1],
  ],
});
