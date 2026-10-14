import { randomUUID } from 'node:crypto';
import { APIRequestContext, expect } from '@playwright/test';
import type { Availability, PageResult, Wallet } from '../../src/app/core/models';

export async function findFreeWindow(
  request: APIRequestContext,
  api: string,
  sources: { assetId: string; headers: Record<string, string> }[],
  preferredStart: Date,
  durationMs: number,
): Promise<Date> {
  const ranges: Availability[] = [];
  for (const source of sources) {
    for (let page = 1; page <= 100; page += 1) {
      const response = await request.get(
        `${api}/assets/${source.assetId}/availabilities?limit=100&page=${page}`,
        { headers: source.headers },
      );
      expect(response.ok(), `Listing availability: ${response.status()}`).toBeTruthy();
      const result = (await response.json()).data as PageResult<Availability>;
      ranges.push(...result.items.filter((slot) => slot.status !== 'CANCELLED'));
      if (page >= result.meta.totalPages) break;
      if (page === 100) throw new Error('Too many availability pages for a live test fixture.');
    }
  }
  const halfHour = 1800000;
  let candidate = Math.ceil(preferredStart.getTime() / halfHour) * halfHour;
  for (const range of ranges.sort(
    (first, second) => new Date(first.startAt).getTime() - new Date(second.startAt).getTime(),
  )) {
    const start = new Date(range.startAt).getTime();
    const end = new Date(range.endAt).getTime();
    if (end <= candidate) continue;
    if (start >= candidate + durationMs) break;
    candidate = Math.ceil(end / halfHour) * halfHour;
  }
  return new Date(candidate);
}

export async function ensureWalletBalance(
  request: APIRequestContext,
  api: string,
  headers: Record<string, string>,
  minimum: number,
): Promise<Wallet> {
  async function read(): Promise<Wallet> {
    const response = await request.get(`${api}/wallet/me`, { headers });
    expect(response.ok(), `Wallet read: ${response.status()}`).toBeTruthy();
    return (await response.json()).data as Wallet;
  }
  let wallet = await read();
  if (wallet.balance < minimum) {
    const topUp = await request.post(`${api}/wallet/top-ups`, {
      headers: { ...headers, 'Idempotency-Key': `live-fixture-topup-${randomUUID()}` },
      data: {
        amount: minimum - wallet.balance + 500000,
        description: 'Saldo simulasi untuk pengujian lokal; bukan transaksi bank nyata.',
      },
    });
    expect(topUp.ok(), `Wallet fixture top-up: ${topUp.status()}`).toBeTruthy();
    wallet = await read();
  }
  expect(wallet.balance).toBeGreaterThanOrEqual(minimum);
  return wallet;
}
