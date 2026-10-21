import { Pipe, PipeTransform } from '@angular/core';

const formatter = new Intl.NumberFormat('id-ID', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** Formats an amount the same way everywhere: Rp800.000 for IDR, otherwise "USD 12,5". */
export function formatMoney(amount: number | string | null | undefined, currency = 'IDR'): string {
  const value = Number(amount ?? 0);
  const formatted = formatter.format(Number.isFinite(value) ? value : 0);
  const code = (currency || 'IDR').toUpperCase();
  return code === 'IDR' ? `Rp${formatted}` : `${code} ${formatted}`;
}

@Pipe({ name: 'money' })
export class MoneyPipe implements PipeTransform {
  transform(amount: number | string | null | undefined, currency?: string | null): string {
    return formatMoney(amount, currency || 'IDR');
  }
}
