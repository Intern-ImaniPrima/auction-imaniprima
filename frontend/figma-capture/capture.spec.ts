import fs from 'node:fs/promises';
import path from 'node:path';

import { expect, Page, test } from '@playwright/test';

import { CAPTURE_SCREENS, CaptureAction, CaptureRole, CaptureScreen } from './screen-manifest';

const PASSWORD = process.env['FIGMA_CAPTURE_PASSWORD'] || 'ImaniPrima@2026';
const OUTPUT_ROOT = path.resolve(process.cwd(), 'figma-captures');
const ACCOUNTS: Record<Exclude<CaptureRole, 'guest'>, { email: string; destination: RegExp }> = {
  buyer: {
    email: 'buyer1@imaniprima.local',
    destination: /\/rentals$/,
  },
  seller: {
    email: 'vendor1@imaniprima.local',
    destination: /\/assets$/,
  },
  admin: {
    email: 'admin1@imaniprima.local',
    destination: /\/admin$/,
  },
};

interface CaptureEntry {
  id: string;
  label: string;
  role: CaptureRole;
  route: string;
  sourceUrl: string;
  viewport: string;
  image: string;
  width: number;
  height: number;
}

function viewportName(projectName: string): 'desktop' | 'mobile' {
  return projectName.includes('mobile') ? 'mobile' : 'desktop';
}

async function login(page: Page, role: Exclude<CaptureRole, 'guest'>): Promise<void> {
  const account = ACCOUNTS[role];
  await page.goto('/auth');
  const form = page.locator('form.auth-form');

  await form.getByLabel('Email').fill(account.email);
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(account.destination);
}

async function applyCaptureAction(page: Page, action?: CaptureAction): Promise<void> {
  if (action === 'open-buyer-request-dialog') {
    await page.getByRole('button', { name: 'Buat kebutuhan', exact: true }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
  }

  if (action === 'open-seller-listing-dialog') {
    await page.getByRole('button', { name: 'Tambah listing', exact: true }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
  }
}

async function settlePage(page: Page): Promise<void> {
  await expect(page.locator('body')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({
    content: `
      *, *::before, *::after {
        animation-duration: 0s !important;
        animation-delay: 0s !important;
        transition-duration: 0s !important;
        transition-delay: 0s !important;
        caret-color: transparent !important;
      }
    `,
  });
  await page.waitForTimeout(500);
}

async function captureScreen(
  page: Page,
  screen: CaptureScreen,
  viewport: 'desktop' | 'mobile',
): Promise<CaptureEntry> {
  await page.goto(screen.route);
  await expect
    .poll(() => new URL(page.url()).pathname, {
      message: `${screen.id} did not open its expected route`,
    })
    .toBe(screen.route);
  await applyCaptureAction(page, screen.action);
  await settlePage(page);

  const dimensions = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    dimensions.width - dimensions.clientWidth,
    `${screen.id} has horizontal overflow`,
  ).toBeLessThanOrEqual(1);

  const imageRelativePath = `${viewport}/${screen.id}.png`;
  await page.screenshot({
    path: path.join(OUTPUT_ROOT, imageRelativePath),
    fullPage: true,
    animations: 'disabled',
  });

  return {
    id: screen.id,
    label: screen.label,
    role: screen.role,
    route: screen.route,
    sourceUrl: page.url(),
    viewport,
    image: imageRelativePath.replaceAll('\\', '/'),
    width: dimensions.width,
    height: dimensions.height,
  };
}

for (const role of ['guest', 'buyer', 'seller', 'admin'] as const) {
  test(`${role} screens are ready for Figma review`, async ({ page }, testInfo) => {
    const viewport = viewportName(testInfo.project.name);
    const screens = CAPTURE_SCREENS.filter((screen) => screen.role === role);

    if (role !== 'guest') {
      await login(page, role);
    }

    const entries: CaptureEntry[] = [];

    for (const screen of screens) {
      entries.push(await captureScreen(page, screen, viewport));
    }

    await fs.writeFile(
      path.join(OUTPUT_ROOT, 'manifests', `${viewport}-${role}.json`),
      `${JSON.stringify(entries, null, 2)}\n`,
      'utf8',
    );
  });
}
