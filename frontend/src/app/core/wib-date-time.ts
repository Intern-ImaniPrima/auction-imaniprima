const WIB_OFFSET = 7 * 60 * 60 * 1000;

export function wibDateTime(value: string | number | Date): string {
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? new Date(time + WIB_OFFSET).toISOString().slice(0, 16) : '';
}

export function parseWibDateTime(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return new Date(NaN);
  const date = new Date(value + ':00+07:00');
  return wibDateTime(date) === value ? date : new Date(NaN);
}

export function nextWibMinute(time = Date.now()): string {
  return wibDateTime(Math.floor(time / 60000) * 60000 + 60000);
}

export function shiftWibMinute(value: string, minutes = 1): string {
  return wibDateTime(parseWibDateTime(value).getTime() + minutes * 60000);
}
