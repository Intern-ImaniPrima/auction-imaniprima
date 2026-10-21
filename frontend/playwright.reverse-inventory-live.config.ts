import { defineConfig } from '@playwright/test';
import base from './playwright.mobile-layout.config';

export default defineConfig({
  ...base,
  testMatch: 'reverse-inventory-live.spec.ts',
  outputDir: 'test-results/reverse-inventory-live-2026-10-19',
  projects: base.projects!.filter((project) => ['desktop', 'mobile-390'].includes(project.name!)),
  use: { ...base.use, timezoneId: 'America/Los_Angeles' },
});
