import { defineConfig } from '@playwright/test';
import base from './playwright.config';

const baseURL = process.env['UAT_BASE_URL'] || 'http://127.0.0.1:4402';
const target = new URL(baseURL);
if (!['localhost', '127.0.0.1'].includes(target.hostname) || target.port !== '4402') {
  throw new Error('Live UAT tests must target the dedicated local container on port 4402.');
}
process.env['E2E_API_BASE_URL'] = `${target.origin}/api/v1`;

export default defineConfig({
  ...base,
  testMatch: [
    'direct-booking-live.spec.ts',
    'reverse-auction-live.spec.ts',
    'generic-rental-live.spec.ts',
    'generic-reverse-live.spec.ts',
    'scheduled-auction-live.spec.ts',
    'uat-container-shell.spec.ts',
    'admin-verification-review.spec.ts',
  ],
  testIgnore: [],
  outputDir: 'test-results/uat',
  use: { ...base.use, baseURL: target.origin, actionTimeout: 12_000 },
  webServer: undefined,
});
