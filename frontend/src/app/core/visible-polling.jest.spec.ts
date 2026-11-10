import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { of, throwError } from 'rxjs';

import { PollResult, pollWhileVisible } from './visible-polling';

describe('pollWhileVisible', () => {
  let visibility: DocumentVisibilityState = 'visible';

  beforeEach(() => {
    jest.useFakeTimers();
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function setVisibility(value: DocumentVisibilityState) {
    visibility = value;
    document.dispatchEvent(new Event('visibilitychange'));
  }

  it('polls at the interval, keeps going after a failure and stops while the tab is hidden', () => {
    let call = 0;
    const request = jest.fn(() => {
      call += 1;
      return call === 2 ? throwError(() => new Error('offline')) : of(call);
    });
    const results: PollResult<number>[] = [];
    const subscription = pollWhileVisible(request, 5).subscribe((result) => results.push(result));
    jest.advanceTimersByTime(0);

    expect(results).toEqual([{ ok: true, data: 1 }]);
    jest.advanceTimersByTime(5000);
    expect(results[1]).toMatchObject({ ok: false });
    jest.advanceTimersByTime(5000);
    expect(results[2]).toEqual({ ok: true, data: 3 });

    setVisibility('hidden');
    jest.advanceTimersByTime(30000);
    expect(request).toHaveBeenCalledTimes(3);

    // Coming back asks at once instead of waiting a full interval.
    setVisibility('visible');
    jest.advanceTimersByTime(0);
    expect(request).toHaveBeenCalledTimes(4);
    subscription.unsubscribe();
  });
});
