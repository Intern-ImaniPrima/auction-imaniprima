import { defineConfig } from '@playwright/test';
import base from './playwright.mobile-layout.config';

export default defineConfig({
  ...base,
  testMatch: 'reverse-receipt-live.spec.ts',
  outputDir: 'test-results/reverse-receipt-live-2026-10-19',
  use: { ...base.use, timezoneId: 'America/Los_Angeles' },
});
