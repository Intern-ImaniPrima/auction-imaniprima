import { describe, expect, it } from '@jest/globals';
import { nextWibMinute, parseWibDateTime, shiftWibMinute, wibDateTime } from './wib-date-time';

describe('WIB date/time contract', () => {
  it('round trips exact minutes independent of the browser timezone', () => {
    expect(parseWibDateTime('2099-10-20T09:17').toISOString()).toBe('2099-10-20T02:17:00.000Z');
    expect(wibDateTime('2099-10-19T18:17:00Z')).toBe('2099-10-20T01:17');
    expect(shiftWibMinute('2099-10-20T23:59')).toBe('2099-10-21T00:00');
  });
  it.each([
    '',
    '2099-02-30T09:00',
    '2099-10-20T24:00',
    '2099-10-20T09:60',
    '2099-10-20',
    '2099-10-20T09:00Z',
  ])('rejects invalid or ambiguous clock input %s', (value) => {
    expect(Number.isNaN(parseWibDateTime(value).getTime())).toBe(true);
  });
  it('moves the minimum to the next representable minute', () => {
    expect(nextWibMinute(Date.parse('2099-10-20T02:17:59Z'))).toBe('2099-10-20T09:18');
  });
});
