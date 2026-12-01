import { Pipe, PipeTransform } from '@angular/core';

import { formatMoney } from './money.pipe';

// Phrases produced by older backend templates, mapped to the product vocabulary.
const PHRASES: Array<[RegExp, string]> = [
  [/\bVerification approved\b/gi, 'Verifikasi disetujui'],
  [/\bVerification rejected\b/gi, 'Verifikasi perlu diperbaiki'],
  [/\bverified\b/gi, 'terverifikasi'],
  [/\bPersonal Id\b/gi, 'Identitas pribadi'],
  [/\bUploaded document:\s*/gi, 'Dokumen terunggah: '],
  [/\bAuction winner selected\b/g, 'Pemenang lelang dipilih'],
  [/\bWallet top up\b/g, 'Isi saldo wallet'],
  [/\bDirect rental\b/g, 'Sewa langsung'],
  [/\bdirect rental\b/g, 'sewa langsung'],
  [/\bRental order\b/g, 'Pesanan sewa'],
  [/\brental order\b/g, 'pesanan sewa'],
  [/\bAuction order\b/g, 'Pesanan lelang'],
  [/\bauction order\b/g, 'pesanan lelang'],
  [/\bPayment\b/g, 'Pembayaran'],
  [/\bpayment\b/g, 'pembayaran'],
  [/^Order\b/g, 'Pesanan'],
  [/\border\b/g, 'pesanan'],
  [/^Auction\b/g, 'Lelang'],
  [/\bauction\b/g, 'lelang'],
  [/^Bid\b/g, 'Penawaran'],
];

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const RAW_AMOUNT = /\b(?:IDR|Rp)\s?(\d+(?:\.\d+)?)\b(?![.,]\d)/g;

/** Makes stored notification copy read consistently: short IDs, Rp amounts, Indonesian terms. */
export function readableNotificationText(text: string | null | undefined): string {
  let value = (text || '').replace(UUID, (id) => `#${id.slice(-8).toUpperCase()}`);
  value = value.replace(RAW_AMOUNT, (_, amount: string) => formatMoney(Number(amount), 'IDR'));
  for (const [pattern, replacement] of PHRASES) value = value.replace(pattern, replacement);
  return value;
}

@Pipe({ name: 'notificationText' })
export class NotificationTextPipe implements PipeTransform {
  transform(text: string | null | undefined): string {
    return readableNotificationText(text);
  }
}
