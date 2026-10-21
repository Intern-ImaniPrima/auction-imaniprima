import { defineConfig } from '@playwright/test';
import base from './playwright.mobile-layout.config';

export default defineConfig({
  ...base,
  testMatch: 'exploratory-readonly-live.spec.ts',
  outputDir: 'test-results/exploratory-readonly-audit',
  use: { ...base.use, trace: 'off', screenshot: 'off', video: 'off' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 } } },
  ],
});
