import { EMPTY, Observable, catchError, map, of, switchMap, timer } from 'rxjs';

export type PollResult<T> = { ok: true; data: T } | { ok: false; error: unknown };

// Repeats a request every `seconds` while the page is visible. A hidden tab stops polling, a
// newer request cancels one still in flight so an old answer never overwrites a new one, and a
// failed request is reported without ending the polling.
export function pollWhileVisible<T>(
  request: () => Observable<T>,
  seconds: number,
): Observable<PollResult<T>> {
  return pageVisibility().pipe(
    switchMap((visible) => (visible ? timer(0, seconds * 1000) : EMPTY)),
    switchMap(() =>
      request().pipe(
        map((data): PollResult<T> => ({ ok: true, data })),
        catchError((error) => of<PollResult<T>>({ ok: false, error })),
      ),
    ),
  );
}

// The current visibility, then every change. Written out instead of fromEvent and its operators,
// which would otherwise join the initial bundle.
function pageVisibility(): Observable<boolean> {
  if (typeof document === 'undefined') return of(true);
  return new Observable<boolean>((subscriber) => {
    let visible = document.visibilityState !== 'hidden';
    subscriber.next(visible);
    const listener = () => {
      const now = document.visibilityState !== 'hidden';
      if (now === visible) return;
      visible = now;
      subscriber.next(visible);
    };
    document.addEventListener('visibilitychange', listener);
    return () => document.removeEventListener('visibilitychange', listener);
  });
}
