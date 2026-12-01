import { describe, expect, it } from '@jest/globals';
import { firstValueFrom, of, Subject } from 'rxjs';
import { collectPages } from './pagination';
import { PageResult } from './models';

const page = (n: number, totalPages: number): PageResult<number> => ({
  items: [n],
  meta: { page: n, totalPages, total: totalPages, limit: 1 },
});
describe('collectPages', () => {
  it('includes results beyond the old five-page tracking limit', async () => {
    expect(await firstValueFrom(collectPages((n) => of(page(n, 8))))).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
  });
  it('starts the next request only after the current page returns', async () => {
    const requests: Subject<PageResult<number>>[] = [];
    const result = firstValueFrom(
      collectPages(() => {
        const request = new Subject<PageResult<number>>();
        requests.push(request);
        return request;
      }),
    );
    expect(requests).toHaveLength(1);
    requests[0].next(page(1, 2));
    requests[0].complete();
    expect(requests).toHaveLength(2);
    requests[1].next(page(2, 2));
    requests[1].complete();
    expect(await result).toEqual([1, 2]);
  });
});
