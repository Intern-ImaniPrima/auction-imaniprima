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

  it('lets an admin finish early only after the scheduled start', () => {
    const now = new Date('2026-07-01T05:00:00.000Z');
    const scheduledEndAt = new Date('2026-07-02T05:00:00.000Z');

    expect(() =>
      assertCompletionWindow({
        allowEarlyCompletion: true,
        scheduledStartAt: new Date('2026-07-01T06:00:00.000Z'),
        scheduledEndAt,
        now
      })
    ).toThrow('Pesanan belum dimulai sehingga belum dapat ditandai selesai.');
    expect(() =>
      assertCompletionWindow({
        allowEarlyCompletion: true,
        scheduledStartAt: new Date('2026-07-01T04:00:00.000Z'),
        scheduledEndAt,
        now
      })
    ).not.toThrow();
  });
});
