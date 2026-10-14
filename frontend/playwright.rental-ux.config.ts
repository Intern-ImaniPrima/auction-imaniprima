import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: 'rental-address-calendar.spec.ts',
  workers: 1,
  retries: 0,
  reporter: 'list',
  outputDir: 'test-results/rental-address-calendar',
  use: { baseURL: 'http://127.0.0.1:4414', channel: 'chrome', trace: 'retain-on-failure' },
  webServer: {
    command: 'npm start -- --host 127.0.0.1 --port 4414 --configuration production',
    url: 'http://127.0.0.1:4414/auth',
    reuseExistingServer: false,
    timeout: 120000,
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 } },
    },
    { name: 'mobile', use: { ...devices['Pixel 7'], channel: 'chrome' } },
  ],
});
