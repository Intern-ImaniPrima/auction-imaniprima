const { waitUntil } = require('../handover/smoke');

afterEach(() => jest.useRealTimers());

it('waits for a scheduled deadline beyond the old fixed twenty-second polling timeout', async () => {
  jest.useFakeTimers({ now: new Date('2026-11-10T07:00:00Z') });
  const target = Date.now() + 21000;
  const waiting = waitUntil(target);
  await jest.advanceTimersByTimeAsync(22000);
  expect(await waiting).toBeGreaterThanOrEqual(target);
});

it('does not delay an already passed deadline', async () => {
  jest.useFakeTimers();
  const target = Date.now() - 1;
  expect(await waitUntil(target)).toBeGreaterThan(target);
  expect(jest.getTimerCount()).toBe(0);
});

it('rejects invalid or unbounded rehearsal deadlines', async () => {
  await expect(waitUntil(NaN)).rejects.toThrow('Invalid rehearsal wait deadline');
  await expect(waitUntil(Date.now() + 180000)).rejects.toThrow('Invalid rehearsal wait deadline');
});
