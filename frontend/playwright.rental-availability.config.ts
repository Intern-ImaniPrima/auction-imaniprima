import { defineConfig } from '@playwright/test';
import base from './playwright.mobile-layout.config';

export default defineConfig({
  ...base,
  testMatch: ['rental-address-calendar.spec.ts'],
  outputDir: 'test-results/rental-availability',
  use: { ...base.use, timezoneId: 'America/Los_Angeles' },
});
