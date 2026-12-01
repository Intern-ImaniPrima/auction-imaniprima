import { describe, expect, it } from '@jest/globals';

import { readableNotificationText } from './notification-text.pipe';

describe('readableNotificationText', () => {
  it('shortens identifiers and translates legacy English terms', () => {
    expect(
      readableNotificationText(
        'Direct rental 8a14e36f-b147-491a-bde8-26474ac26b55 sudah ditandai selesai.',
      ),
    ).toBe('Sewa langsung #4AC26B55 sudah ditandai selesai.');
    expect(readableNotificationText('Payment berhasil')).toBe('Pembayaran berhasil');
    expect(readableNotificationText('Auction winner selected')).toBe('Pemenang lelang dipilih');
    expect(readableNotificationText('Wallet top up berhasil')).toBe('Isi saldo wallet berhasil');
    expect(readableNotificationText('Verification approved')).toBe('Verifikasi disetujui');
    expect(readableNotificationText('Personal Id')).toBe('Identitas pribadi');
    expect(readableNotificationText('Uploaded document: KTP')).toBe('Dokumen terunggah: KTP');
  });

  it('formats raw rupiah amounts', () => {
    expect(readableNotificationText('Pembayaran simulasi IDR 800000 berhasil')).toBe(
      'Pembayaran simulasi Rp800.000 berhasil',
    );
  });
  it('uses the same trailing reference as order headers for every UUID in a message', () => {
    expect(
      readableNotificationText(
        'Pesanan 11111111-1111-4111-8111-222233334444 dan 55555555-5555-4555-8555-666677778888.',
      ),
    ).toBe('Pesanan #33334444 dan #77778888.');
  });

  it('leaves already formatted Indonesian copy unchanged', () => {
    const text = 'Seller siap memenuhi pesanan dengan nilai Rp1.000.000.';
    expect(readableNotificationText(text)).toBe(text);
  });
});
