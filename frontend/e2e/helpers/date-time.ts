import type { Locator } from '@playwright/test';

export async function fillDateTime(scope: Locator, label: string, value: string): Promise<void> {
  await scope.getByLabel(label, { exact: true }).fill(value.slice(0, 10));
  await scope.getByLabel(`Jam ${label}`, { exact: true }).selectOption(value.slice(11, 13));
  await scope.getByLabel(`Menit ${label}`, { exact: true }).selectOption(value.slice(14, 16));
}
