import { describe, expect, it } from '@jest/globals';
import { apiErrorMessage, orderStatusLabel, shortReference } from './order-display';

describe('order-display helpers', () => {
  it('formats all order and rental statuses in Indonesian', () => {
    expect(orderStatusLabel('PENDING_PAYMENT')).toBe('Menunggu pembayaran');
    expect(orderStatusLabel('CONFIRMED')).toBe('Dikonfirmasi');
    expect(orderStatusLabel('COMPLETED')).toBe('Selesai');
    expect(orderStatusLabel('CANCELLED')).toBe('Dibatalkan');
  });

  it('shortens long UUID references to uppercase last 8 characters', () => {
    expect(shortReference(null)).toBe('-');
    expect(shortReference('')).toBe('-');
    expect(shortReference('abc-123')).toBe('ABC-123');
    expect(shortReference('aaaaaaaa-0000-0000-0000-123456789abc')).toBe('56789ABC');
  });

  it('extracts API error messages cleanly with optional top-level fallback', () => {
    expect(apiErrorMessage(null, 'Fallback')).toBe('Fallback');
    expect(apiErrorMessage({ error: { message: 'Server error' } }, 'Fallback')).toBe(
      'Server error',
    );
    expect(apiErrorMessage({ error: { errors: [{ message: 'Field invalid' }] } }, 'Fallback')).toBe(
      'Field invalid',
    );
    expect(apiErrorMessage({ message: 'Generic' }, 'Fallback')).toBe('Fallback');
    expect(apiErrorMessage({ message: 'Generic' }, 'Fallback', true)).toBe('Generic');
  });
});
