import { defineConfig } from '@playwright/test';
import base from './playwright.mobile-layout.config';

export default defineConfig({
  ...base,
  testMatch: ['notification-pagination.spec.ts', 'notification-realtime-lifecycle.spec.ts'],
  outputDir: 'test-results/remediation-browser',
  use: { ...base.use, trace: 'off', video: 'off' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 } } },
  ],
});
