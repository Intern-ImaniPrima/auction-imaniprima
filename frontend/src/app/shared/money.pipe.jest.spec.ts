import { describe, expect, it } from '@jest/globals';

import { MoneyPipe, formatMoney } from './money.pipe';

describe('MoneyPipe', () => {
  it('formats rupiah without a currency code and with Indonesian grouping', () => {
    expect(formatMoney(800000, 'IDR')).toBe('Rp800.000');
    expect(new MoneyPipe().transform(2500000)).toBe('Rp2.500.000');
  });

  it('keeps fractional amounts instead of rounding them away', () => {
    expect(formatMoney(1250.5, 'IDR')).toBe('Rp1.250,5');
  });

  it('prefixes other currencies with their code', () => {
    expect(formatMoney(12.5, 'usd')).toBe('USD 12,5');
  });

  it('treats missing values as zero', () => {
    expect(new MoneyPipe().transform(null, null)).toBe('Rp0');
  });
});
