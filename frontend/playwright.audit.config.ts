import { defineConfig } from '@playwright/test';
import base from './playwright.unit-browser.config';

export default defineConfig({
  ...base,
  testMatch: ['audit-remediation.spec.ts'],
  outputDir: 'test-results/audit-remediation',
});
