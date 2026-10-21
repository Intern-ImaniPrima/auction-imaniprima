import { defineConfig } from '@playwright/test';
import base from './playwright.mobile-layout.config';

export default defineConfig({
  ...base,
  testMatch: 'pricing-browser-matrix.spec.ts',
  outputDir: 'test-results/pricing-browser-matrix',
  projects: ['America/Los_Angeles', 'Pacific/Kiritimati'].flatMap((timezoneId) => [
    {
      name: `desktop-${timezoneId.split('/')[1]}`,
      use: { viewport: { width: 1440, height: 900 }, timezoneId },
    },
    {
      name: `mobile-${timezoneId.split('/')[1]}`,
      use: { viewport: { width: 390, height: 844 }, timezoneId },
    },
  ]),
});
