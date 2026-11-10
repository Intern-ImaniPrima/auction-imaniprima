import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: 'pre-handover-live.spec.ts',
  workers: 1,
  retries: 0,
  timeout: 240_000,
  outputDir: 'test-results/pre-handover-browser',
  reporter: [['list'], ['json', { outputFile: 'test-results/pre-handover-browser/results.json' }]],
  use: {
    baseURL: 'http://127.0.0.1:4318',
    channel: 'chrome',
    trace: 'off',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 1000 } } },
    {
      name: 'mobile',
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
  ],
});
