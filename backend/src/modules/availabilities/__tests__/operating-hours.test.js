const { assertOperatingRange, assertOperatingWindow, operatingHoursSchema } = require('../operating-hours');
const { createAvailabilitySchema, updateAvailabilitySchema } = require('../availability.validation');

const hours = { timeZone: 'Asia/Jakarta', daysOfWeek: [1, 2, 3, 4, 5], opensAt: '09:00', closesAt: '17:00' };
const range = (from, to, rule = hours) => assertOperatingRange(rule, new Date(from), new Date(to));

describe('operating hours', () => {
  it('accepts exact minute precision and the closing boundary in WIB', () => {
    expect(() => range('2026-10-14T02:15:00Z', '2026-10-14T10:00:00Z')).not.toThrow();
  });
  it.each([
    ['2026-10-14T01:59:00Z', '2026-10-14T03:00:00Z'],
    ['2026-10-14T02:00:00Z', '2026-10-14T10:00:00.001Z'],
    ['2026-10-18T02:00:00Z', '2026-10-18T03:00:00Z'],
    ['2026-10-14T09:00:00Z', '2026-10-15T03:00:00Z']
  ])('rejects use outside the session %s to %s', (from, to) => {
    expect(() => range(from, to)).toThrow('jam operasional');
  });
  it('preserves continuous multi-day rentals when the restriction is off', () => {
    expect(() => range('2026-10-14T02:00:00Z', '2026-10-17T02:00:00Z', null)).not.toThrow();
  });
  it.each([
    { daysOfWeek: [] },
    { daysOfWeek: [1, 1] },
    { daysOfWeek: [8] },
    { opensAt: '17:00', closesAt: '09:00' },
    { opensAt: '09:00', closesAt: '09:00' },
    { opensAt: '9:00' },
    { timeZone: 'invalid' }
  ])('rejects invalid operating configuration %j', (overrides) => {
    expect(operatingHoursSchema.safeParse({ ...hours, ...overrides }).success).toBe(false);
  });
  it('accepts optional create, edit and clear values', () => {
    expect(
      createAvailabilitySchema.safeParse({
        startAt: '2099-10-14T00:00:00Z',
        endAt: '2099-10-30T12:00:00Z',
        operatingHours: hours
      }).success
    ).toBe(true);
    expect(updateAvailabilitySchema.safeParse({ operatingHours: null }).success).toBe(true);
  });
  it('rejects a period containing no opening session', () => {
    expect(() =>
      assertOperatingWindow(hours, new Date('2026-10-17T00:00:00Z'), new Date('2026-10-18T12:00:00Z'))
    ).toThrow('tidak memuat sesi');
  });
});
