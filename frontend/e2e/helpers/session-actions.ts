import { expect, Page } from '@playwright/test';

export async function expectSessionActions(page: Page): Promise<void> {
  const mobileMenu = page.locator('.mobile-navigation button');
  if (await mobileMenu.isVisible()) await expect(mobileMenu).toBeVisible();
  else await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
}

export async function logoutFromWorkspace(page: Page): Promise<void> {
  const mobileMenu = page.locator('.mobile-navigation button');
  if (await mobileMenu.isVisible()) {
    await mobileMenu.click();
    await page
      .locator('.mobile-account-dialog')
      .getByRole('button', { name: 'Keluar', exact: true })
      .click();
  } else {
    await page.getByRole('button', { name: 'Keluar', exact: true }).click();
  }
}
