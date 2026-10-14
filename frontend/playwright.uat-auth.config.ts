import { defineConfig } from '@playwright/test';
import uat from './playwright.uat.config';

// Each auth suite stays within the real IP rate limit; do not combine them or disable the limit.
const suites: Record<string, string> = {
  password: 'password-throttle-live.spec.ts',
  mfa: 'mfa-security-live.spec.ts',
  session: 'browser-session-live.spec.ts',
};
const suite = process.env['UAT_AUTH_SUITE'] || 'password';
if (!suites[suite]) throw new Error('UAT_AUTH_SUITE must be password, mfa or session.');

export default defineConfig({
  ...uat,
  testMatch: [suites[suite]],
  outputDir: 'test-results/uat-auth',
});
