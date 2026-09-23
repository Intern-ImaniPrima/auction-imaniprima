const { assertCompletionWindow, normalizeScheduledEnd } = require('../completion-window');

describe('Completion window policy', () => {
  const now = new Date('2026-08-11T08:00:00.000Z');

  it('blocks seller completion before the scheduled end time', () => {
    expect(() =>
      assertCompletionWindow({
        scheduledEndAt: '2026-08-11T10:00:00.000Z',
        now,
        subject: 'Rental'
      })
    ).toThrow('Rental cannot be completed before the scheduled end time');
  });

  it('allows completion at or after the scheduled end time', () => {
    expect(() =>
      assertCompletionWindow({
        scheduledEndAt: '2026-08-11T08:00:00.000Z',
        now
      })
    ).not.toThrow();
  });

  it('allows an explicit operational override', () => {
    expect(() =>
      assertCompletionWindow({
        allowEarlyCompletion: true,
        scheduledEndAt: '2099-08-11T08:00:00.000Z',
        now
      })
    ).not.toThrow();
  });

  it('keeps legacy records without a usable end time compatible', () => {
    expect(normalizeScheduledEnd(null)).toBeNull();
    expect(normalizeScheduledEnd('invalid')).toBeNull();
    expect(() => assertCompletionWindow({ scheduledEndAt: null, now })).not.toThrow();
  });
});
