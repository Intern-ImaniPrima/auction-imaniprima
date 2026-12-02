import { defineConfig } from '@playwright/test';
import base from './playwright.config';

const port = process.env['E2E_PORT'] || '4400';
const origin = `http://localhost:${port}`;
const servers = Array.isArray(base.webServer) ? base.webServer : [];
const backendServer = servers[0];
const schema = process.env['E2E_DATABASE_SCHEMA'];
const spec = process.env['E2E_SPEC'];

export default defineConfig({
  ...base,
  ...(spec ? { testMatch: spec } : {}),
  testIgnore: [],
  outputDir: process.env['E2E_OUTPUT_DIR'] || 'test-results/live',
  use: { ...base.use, baseURL: origin, actionTimeout: 10_000 },
  webServer: [
    ...(backendServer
      ? [
          {
            ...backendServer,
            env: {
              ...backendServer.env,
              FRONTEND_BASE_URL: origin,
              CORS_ALLOWED_ORIGINS: origin,
              ...(schema ? { E2E_DATABASE_SCHEMA: schema } : {}),
              ...(process.env['AUDIT_LOG_IN_TESTS_ENABLED']
                ? { AUDIT_LOG_IN_TESTS_ENABLED: process.env['AUDIT_LOG_IN_TESTS_ENABLED'] }
                : {}),
            },
          },
        ]
      : []),
    {
      command: `npm start -- --host localhost --port ${port} --configuration e2e`,
      url: `${origin}/auth`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
