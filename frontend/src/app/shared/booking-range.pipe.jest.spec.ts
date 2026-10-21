import { describe, expect, it } from '@jest/globals';
import { BookingRangePipe } from './booking-range.pipe';

describe('WIB booking range', () => {
  const pipe = new BookingRangePipe();
  it('shows both dates across a month/year boundary in WIB', () => {
    const label = pipe.transform('2026-12-31T16:00:00Z', '2026-12-31T18:00:00Z');
    expect(label).toContain('31 Des 2026');
    expect(label).toContain('1 Jan 2027');
    expect(label).toContain('23.00');
    expect(label).toContain('01.00');
  });
  it('keeps one date for a same-day interval', () => {
    expect(pipe.transform('2026-10-17T02:00:00Z', '2026-10-17T04:00:00Z')).toBe(
      '17 Okt 2026, 09.00 - 11.00 WIB',
    );
  });
  it('does not render Invalid Date for missing schedule data', () => {
    expect(pipe.transform(null, '')).toBe('Jadwal belum tersedia');
  });
});
