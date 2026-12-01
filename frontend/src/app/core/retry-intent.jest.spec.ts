import { describe, expect, it } from '@jest/globals';
import { RetryIntent } from './retry-intent';

describe('RetryIntent', () => {
  it('reuses a key after an ambiguous response, but not for a changed or completed intent', () => {
    const intent = new RetryIntent();
    const payload = { amount: 100000, currency: 'IDR' };
    const key = intent.forPayload(payload);
    expect(intent.forPayload({ ...payload })).toBe(key);
    expect(intent.forPayload({ ...payload, amount: 200000 })).not.toBe(key);
    const changed = intent.forPayload(payload);
    intent.clear();
    expect(intent.forPayload(payload)).not.toBe(changed);
    expect(new RetryIntent().forPayload(payload)).not.toBe(key);
  });
});
