import { EMPTY, Observable, expand, reduce, throwError } from 'rxjs';
import { PageResult } from './models';

/** Sequential compatibility loader; large workspaces should use server-side page navigation. */
export function collectPages<T>(
  fetch: (page: number) => Observable<PageResult<T>>,
): Observable<T[]> {
  return fetch(1).pipe(
    expand((result) => {
      if (result.meta.page >= result.meta.totalPages) return EMPTY;
      if (result.meta.page >= 1000)
        return throwError(
          () => new Error('Data terlalu besar untuk dimuat sekaligus. Persempit pencarian.'),
        );
      return fetch(result.meta.page + 1);
    }, 1),
    reduce((items, page) => {
      items.push(...page.items);
      return items;
    }, [] as T[]),
  );
}

export function collectedPage<T>(items: T[]): PageResult<T> {
  return {
    items,
    meta: { page: 1, limit: items.length, total: items.length, totalPages: items.length ? 1 : 0 },
  };
}
