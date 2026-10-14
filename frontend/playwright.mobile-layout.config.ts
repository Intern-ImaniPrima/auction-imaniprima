import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: ['mobile-layout.spec.ts', 'rental-catalog-filters.spec.ts'],
  workers: 1,
  retries: 0,
  reporter: 'list',
  outputDir: 'test-results/mobile-layout',
  use: {
    baseURL: 'http://127.0.0.1:4300',
    channel: 'chrome',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm start -- --host 127.0.0.1 --port 4300',
    url: 'http://127.0.0.1:4300/auth',
    reuseExistingServer: !process.env['CI'],
    timeout: 120_000,
  },
  projects: [
    ...[320, 390, 430].map((width) => ({
      name: `mobile-${width}`,
      use: { ...devices['Pixel 7'], viewport: { width, height: 844 }, channel: 'chrome' },
    })),
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
  ],
});
