import { defineConfig } from '@playwright/test';
import base from './playwright.config';

export default defineConfig({
  ...base,
  testIgnore: (base.testIgnore as string[]).filter(
    (name) => !name.includes('rental-amendment-live'),
  ),
  outputDir: 'test-results/codex-browser',
  reporter: [
    ['list'],
    ['html', { outputFolder: 'test-results/codex-browser-report', open: 'never' }],
  ],
  use: { ...base.use, baseURL: 'http://localhost:4303' },
  webServer: [
    {
      command: 'node ../backend/scripts/start-isolated-e2e.js',
      url: 'http://127.0.0.1:3203/api/v1/health/ready',
      reuseExistingServer: false,
      timeout: 120000,
      env: {
        PORT: '3203',
        BIND_HOST: '127.0.0.1',
        NODE_ENV: 'test',
        FRONTEND_BASE_URL: 'http://localhost:4303',
        CORS_ALLOWED_ORIGINS: 'http://localhost:4303',
        MFA_ADMIN_REQUIRED: 'false',
        STORAGE_PROVIDER: 'local',
        UPLOAD_ROOT: 'test-results/codex-browser/uploads',
        RATE_LIMIT_ENABLED: 'false',
        AUCTION_AUTO_CLOSE_ENABLED: 'false',
        AUCTION_ORDER_PAYMENT_EXPIRY_ENABLED: 'false',
        RENTAL_PAYMENT_EXPIRY_ENABLED: 'false',
        IDEMPOTENCY_CLEANUP_ENABLED: 'false',
        AUTH_EMAIL_OUTBOX_PUBLISHER_ENABLED: 'false',
        AUTH_EMAIL_OUTBOX_CLEANUP_ENABLED: 'false',
        NOTIFICATION_OUTBOX_PUBLISHER_ENABLED: 'true',
        NOTIFICATION_OUTBOX_CLEANUP_ENABLED: 'false',
      },
    },
    {
      command:
        'npm start -- --host localhost --port 4303 --configuration development --proxy-config proxy.codex-e2e.json',
      url: 'http://localhost:4303/auth',
      reuseExistingServer: false,
      timeout: 120000,
    },
  ],
});
