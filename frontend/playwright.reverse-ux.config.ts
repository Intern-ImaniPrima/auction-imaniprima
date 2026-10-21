import base from './playwright.rental-ux.config';
import { defineConfig } from '@playwright/test';

export default defineConfig({
  ...base,
  testMatch: 'reverse-auction-offer.spec.ts',
  outputDir: 'test-results/reverse-auction-offer',
  use: { ...base.use, baseURL: 'http://127.0.0.1:4415', timezoneId: 'America/Los_Angeles' },
  webServer: {
    command: 'npm start -- --host 127.0.0.1 --port 4415 --configuration production',
    url: 'http://127.0.0.1:4415/auth',
    reuseExistingServer: false,
    timeout: 120000,
  },
});
