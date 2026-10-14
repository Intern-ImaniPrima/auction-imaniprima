import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: 'notification-realtime-lifecycle.spec.ts',
  workers: 1,
  retries: 0,
  reporter: 'list',
  outputDir: 'test-results/realtime-lifecycle',
  use: {
    baseURL: 'http://127.0.0.1:4410',
    channel: 'chrome',
    trace: 'off',
    screenshot: 'only-on-failure',
    actionTimeout: 12_000,
  },
  webServer: {
    command: 'npm start -- --host 127.0.0.1 --port 4410 --configuration production',
    url: 'http://127.0.0.1:4410/auth',
    reuseExistingServer: false,
    timeout: 120_000,
  },
  projects: [
    { name: 'desktop-chrome', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-chrome', use: { ...devices['Pixel 7'], channel: 'chrome' } },
  ],
});
