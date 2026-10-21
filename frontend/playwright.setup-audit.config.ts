import { defineConfig } from '@playwright/test';
import base from './playwright.config';

const servers = Array.isArray(base.webServer) ? base.webServer : [];
export default defineConfig({
  ...base,
  use: { ...base.use, baseURL: 'http://localhost:4400' },
  webServer: [
    {
      ...servers[0],
      env: {
        ...servers[0]?.env,
        FRONTEND_BASE_URL: 'http://localhost:4400',
        CORS_ALLOWED_ORIGINS: 'http://localhost:4400',
      },
    },
    {
      command: 'npm start -- --host localhost --port 4400 --configuration e2e',
      url: 'http://localhost:4400/auth',
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
