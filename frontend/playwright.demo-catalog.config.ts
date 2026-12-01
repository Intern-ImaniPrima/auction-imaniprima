import { defineConfig } from '@playwright/test';
import base from './playwright.mobile-layout.config';

export default defineConfig({
  ...base,
  testMatch: 'demo-catalog-live.spec.ts',
  outputDir: 'test-results/marketplace-activity',
  use: { ...base.use, trace: 'off', screenshot: 'off', video: 'off' },
  projects: [
    { name: 'desktop', grep: /@desktop/, use: { viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', grep: /@mobile/, use: { viewport: { width: 390, height: 844 } } },
  ],
});
