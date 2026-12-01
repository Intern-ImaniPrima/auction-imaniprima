import { chromium, defineConfig } from '@playwright/test';
import isolated from './playwright.codex.config';
import baseline from './playwright.config';

const runId = process.env['CLOSEOUT_RUN_ID'] || 'latest';

export default defineConfig({
  ...isolated,
  testIgnore: baseline.testIgnore,
  outputDir: `test-results/closeout-e2e/${runId}/artifacts`,
  reporter: [['list'], ['json', { outputFile: `test-results/closeout-e2e/${runId}/results.json` }]],
  use: {
    ...isolated.use,
    channel: undefined,
    launchOptions: {
      executablePath: process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE'] || chromium.executablePath(),
    },
  },
  projects: baseline.projects?.map((project) => ({
    ...project,
    use: { ...project.use, channel: undefined },
  })),
});
