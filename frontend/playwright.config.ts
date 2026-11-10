import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  // Live-write scenarios require their dedicated database and storage configurations.
  testIgnore: [
    '**/pre-handover-live.spec.ts',
    '**/rental-amendment-live.spec.ts',
    '**/demo-catalog-live.spec.ts',
    '**/curated-*.spec.ts',
    '**/exploratory-readonly-live.spec.ts',
    '**/reverse-receipt-live.spec.ts',
    '**/reverse-inventory-live.spec.ts',
    '**/listing-publication-live.spec.ts',
    '**/admin-storage-live.spec.ts',
    '**/direct-booking-live.spec.ts',
    '**/reverse-auction-live.spec.ts',
    '**/category-onboarding-live.spec.ts',
    '**/generic-rental-live.spec.ts',
    '**/generic-reverse-live.spec.ts',
    '**/scheduled-auction-live.spec.ts',
    '**/uat-container-shell.spec.ts',
    '**/mfa-security-live.spec.ts',
    '**/password-throttle-live.spec.ts',
    '**/browser-session-live.spec.ts',
  ],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:4300',
    channel: 'chrome',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'npm --prefix ../backend run start:e2e',
      url: 'http://localhost:3200/api/v1/health/ready',
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        PORT: '3200',
        NODE_ENV: 'test',
        FRONTEND_BASE_URL: 'http://localhost:4300',
        CORS_ALLOWED_ORIGINS: 'http://localhost:4300',
        STORAGE_PROVIDER: 'local',
        UPLOAD_ROOT: 'test-results/e2e/uploads',
        RATE_LIMIT_ENABLED: 'false',
        AUCTION_AUTO_CLOSE_ENABLED: 'false',
        AUCTION_ORDER_PAYMENT_EXPIRY_ENABLED: 'false',
        RENTAL_PAYMENT_EXPIRY_ENABLED: 'false',
        IDEMPOTENCY_CLEANUP_ENABLED: 'false',
        AUTH_EMAIL_OUTBOX_PUBLISHER_ENABLED: 'false',
        AUTH_EMAIL_OUTBOX_CLEANUP_ENABLED: 'false',
        NOTIFICATION_OUTBOX_PUBLISHER_ENABLED: 'false',
        NOTIFICATION_OUTBOX_CLEANUP_ENABLED: 'false',
      },
    },
    {
      command: 'npm start -- --host localhost --port 4300 --configuration e2e',
      url: 'http://localhost:4300/auth',
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
  projects: [
    {
      name: 'desktop-chrome',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'mobile-chrome',
      use: {
        ...devices['Pixel 7'],
        channel: 'chrome',
      },
    },
  ],
});
