import { defineConfig } from '@playwright/test';
import base from './playwright.mobile-layout.config';
export default defineConfig({
  ...base,
  testMatch: ['member-chat.spec.ts'],
  outputDir: 'test-results/member-chat-2026-10-19',
});
