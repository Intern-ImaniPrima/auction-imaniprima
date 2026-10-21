import { describe, expect, it } from '@jest/globals';

import { readableNotificationText } from './notification-text.pipe';

describe('readableNotificationText', () => {
  it('shortens identifiers and translates legacy English terms', () => {
    expect(
      readableNotificationText(
        'Direct rental 8a14e36f-b147-491a-bde8-26474ac26b55 sudah ditandai selesai.',
      ),
    ).toBe('Sewa langsung #8A14E36F sudah ditandai selesai.');
    expect(readableNotificationText('Payment berhasil')).toBe('Pembayaran berhasil');
    expect(readableNotificationText('Auction winner selected')).toBe('Pemenang lelang dipilih');
  });

  it('formats raw rupiah amounts', () => {
    expect(readableNotificationText('Pembayaran simulasi IDR 800000 berhasil')).toBe(
      'Pembayaran simulasi Rp800.000 berhasil',
    );
  });

  it('leaves already formatted Indonesian copy unchanged', () => {
    const text = 'Seller siap memenuhi pesanan dengan nilai Rp1.000.000.';
    expect(readableNotificationText(text)).toBe(text);
  });
});
