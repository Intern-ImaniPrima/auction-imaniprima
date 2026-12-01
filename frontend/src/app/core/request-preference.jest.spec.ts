import { describe, expect, it } from '@jest/globals';
import { isNoPreference } from './request-preference';
describe('Explicit request preference', () => {
  it('accepts only the canonical object, not ordinary words or malformed objects', () => {
    expect(isNoPreference({ preference: 'ANY' })).toBe(true);
    for (const value of [
      'Bebas',
      'ANY',
      null,
      [],
      { preference: 'ANY', capacity: 0 },
      { preference: 'any' },
    ])
      expect(isNoPreference(value)).toBe(false);
  });
});
