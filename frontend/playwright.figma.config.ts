import { defineConfig, devices } from '@playwright/test';

import baseConfig from './playwright.config';

export default defineConfig({
  ...baseConfig,
  testDir: './figma-capture',
  outputDir: './figma-captures/test-artifacts',
  globalSetup: './figma-capture/global-setup.ts',
  globalTeardown: './figma-capture/global-teardown.ts',
  reporter: [['list']],
  timeout: 240_000,
  expect: {
    timeout: 15_000,
  },
  use: {
    ...baseConfig.use,
    screenshot: 'off',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'figma-desktop',
      use: {
        ...devices['Desktop Chrome'],
        channel: 'chrome',
        viewport: { width: 1440, height: 1024 },
        deviceScaleFactor: 1,
      },
    },
    {
      name: 'figma-mobile',
      use: {
        ...devices['Pixel 7'],
        channel: 'chrome',
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 1,
      },
    },
  ],
});
