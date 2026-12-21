import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.UNIT_BROWSER_PORT || 4412);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './e2e',
  testMatch: [
    'unit-browser-boundaries.spec.ts',
    'account-security-boundaries.spec.ts',
    'guide-review.spec.ts',
  ],
  workers: 1,
  retries: 0,
  reporter: 'list',
  outputDir: 'test-results/unit-browser-boundaries',
  use: {
    baseURL,
    channel: 'chrome',
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: `npm start -- --host 127.0.0.1 --port ${port} --configuration production`,
    url: `${baseURL}/auth`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
  projects: [
    { name: 'desktop-chrome', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-chrome', use: { ...devices['Pixel 7'], channel: 'chrome' } },
  ],
});
