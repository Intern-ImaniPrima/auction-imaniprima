import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: ['unit-browser-boundaries.spec.ts', 'account-security-boundaries.spec.ts'],
  workers: 1,
  retries: 0,
  reporter: 'list',
  outputDir: 'test-results/unit-browser-boundaries',
  use: {
    baseURL: 'http://127.0.0.1:4412',
    channel: 'chrome',
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'npm start -- --host 127.0.0.1 --port 4412 --configuration production',
    url: 'http://127.0.0.1:4412/auth',
    reuseExistingServer: false,
    timeout: 120_000,
  },
  projects: [
    { name: 'desktop-chrome', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-chrome', use: { ...devices['Pixel 7'], channel: 'chrome' } },
  ],
});
