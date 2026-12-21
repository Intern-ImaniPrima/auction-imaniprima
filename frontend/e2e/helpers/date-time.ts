import { expect, type Locator } from '@playwright/test';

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
    await expect(dateField).toHaveValue(value.slice(0, 10).split('-').reverse().join('/'));
  } else await dateField.fill(value.slice(0, 10));
  const hourSelect = scope.getByLabel(`Jam ${label}`, { exact: true });
  const hour = value.slice(11, 13);
  await expect(hourSelect.locator(`option[value="${hour}"]`)).toBeEnabled();
  await hourSelect.selectOption(hour);
  const minuteSelect = scope.getByLabel(`Menit ${label}`, { exact: true });
  const minute = value.slice(14, 16);
  await expect(minuteSelect.locator(`option[value="${minute}"]`)).toBeEnabled();
  await minuteSelect.selectOption(minute);
}
