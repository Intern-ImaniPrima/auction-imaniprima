import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: [
    'map-fullscreen.spec.ts',
    'orders-workspace.spec.ts',
    'rental-address-calendar.spec.ts',
  ],
  workers: 1,
  retries: 0,
  reporter: [
    ['list'],
    ['json', { outputFile: 'test-results/mentor-feedback-2026-12-08-browser.json' }],
  ],
  outputDir: 'test-results/mentor-feedback-2026-12-08-browser',
  use: {
    baseURL: 'http://localhost:4303',
    channel: 'chrome',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command:
      'npm start -- --host localhost --port 4303 --configuration development --proxy-config proxy.codex-e2e.json',
    url: 'http://localhost:4303/auth',
    reuseExistingServer: false,
    timeout: 120000,
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'mobile',
      use: { ...devices['Pixel 7'], channel: 'chrome', viewport: { width: 375, height: 812 } },
    },
    {
      name: 'landscape',
      use: { ...devices['Desktop Chrome'], viewport: { width: 812, height: 375 } },
    },
  ],
});
