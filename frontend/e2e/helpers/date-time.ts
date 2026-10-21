import type { Locator } from '@playwright/test';

export async function fillDateTime(scope: Locator, label: string, value: string): Promise<void> {
  const dateField = scope.getByLabel(label, { exact: true });
  if ((await dateField.getAttribute('readonly')) !== null) {
    await dateField.click();
    const calendar = scope.locator('app-availability-calendar');
    const targetMonth = value.slice(0, 7);
    for (let attempt = 0; attempt < 24; attempt++) {
      const visibleMonth = await calendar.locator('time[datetime]').getAttribute('datetime');
      if (visibleMonth === targetMonth) break;
      await calendar
        .getByRole('button', {
          name: visibleMonth! < targetMonth ? 'Bulan berikutnya' : 'Bulan sebelumnya',
        })
        .click();
    }
    await calendar.locator(`button[data-date="${value.slice(0, 10)}"]`).click();
  } else await dateField.fill(value.slice(0, 10));
  await scope.getByLabel(`Jam ${label}`, { exact: true }).selectOption(value.slice(11, 13));
  await scope.getByLabel(`Menit ${label}`, { exact: true }).selectOption(value.slice(14, 16));
}
