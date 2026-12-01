import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of, throwError } from 'rxjs';

import { ApiClientService } from './api-client.service';
import { FinanceApiService } from './finance-api.service';
import { RentalChangeRequest } from './models';
import {
  CatalogAttributeFilter,
  CreateRentalPayload,
  RentalApiService,
} from './rental-api.service';

describe('RentalApiService', () => {
  let service: RentalApiService;
  let api: { [K in 'get' | 'post' | 'patch']: jest.Mock<ApiClientService[K]> };

  beforeEach(() => {
    api = {
      get: jest.fn<ApiClientService['get']>(),
      post: jest.fn<ApiClientService['post']>(),
      patch: jest.fn<ApiClientService['patch']>(),
    };
    TestBed.configureTestingModule({
      providers: [RentalApiService, { provide: ApiClientService, useValue: api }],
    });
    service = TestBed.inject(RentalApiService);
  });

  it('sends the selected booking range without changing it', () => {
    const payload: CreateRentalPayload = {
      availabilityId: 'availability-1',
      startAt: '2030-01-01T10:00:00.000Z',
      endAt: '2030-01-01T12:00:00.000Z',
      notes: 'Persiapan dimulai sebelum acara.',
    };

    service.create(payload);

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/rentals', payload);
  });
  it('uses the safe public catalogue only when explicitly requested', () => {
    service.listCatalog({ query: 'truk' }, true);
    expect(api.get).toHaveBeenLastCalledWith('/public/catalog?page=1&limit=6&sort=SOONEST&q=truk');
    service.listCatalog();
    expect(api.get).toHaveBeenLastCalledWith('/rentals/catalog?page=1&limit=6&sort=SOONEST');
  });

  it('loads all public calendar pages, including reserved and blocked states', () => {
    api.get
      .mockReturnValueOnce(
        of({
          items: [
            { id: 'available', status: 'AVAILABLE' },
            { id: 'reserved', status: 'RESERVED' },
          ],
          meta: { page: 1, totalPages: 2 },
        }),
      )
      .mockReturnValueOnce(
        of({
          items: [
            { id: 'later', status: 'AVAILABLE' },
            { id: 'blocked', status: 'BLOCKED' },
          ],
          meta: { page: 2, totalPages: 2 },
        }),
      );
    const next = jest.fn();
    service.listAssetAvailabilities('listing-1').subscribe(next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          { id: 'available', status: 'AVAILABLE' },
          { id: 'reserved', status: 'RESERVED' },
          { id: 'later', status: 'AVAILABLE' },
          { id: 'blocked', status: 'BLOCKED' },
        ],
      }),
    );
    expect(api.get).toHaveBeenLastCalledWith(
      '/assets/listing-1/availabilities?view=calendar&limit=100&page=2',
    );
  });

  it('fails the calendar rather than silently showing partial availability', () => {
    api.get
      .mockReturnValueOnce(of({ items: [{ id: 'first' }], meta: { page: 1, totalPages: 2 } }))
      .mockReturnValueOnce(throwError(() => new Error('Connection failed')));
    const next = jest.fn();
    const error = jest.fn();
    service.listAssetAvailabilities('listing-1').subscribe({ next, error });
    expect(next).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
  });

  it('bounds excessive calendar pagination and supports an empty calendar', () => {
    api.get.mockReturnValue(of({ items: [], meta: { page: 1, totalPages: 0 } }));
    const empty = jest.fn();
    service.listAssetAvailabilities('empty').subscribe(empty);
    expect(empty).toHaveBeenCalledWith(expect.objectContaining({ items: [] }));
    let page = 0;
    api.get.mockImplementation(<T>() =>
      of({ items: [], meta: { page: ++page, totalPages: 101 } } as T),
    );
    const next = jest.fn();
    const error = jest.fn();
    service.listAssetAvailabilities('large').subscribe({ next, error });
    expect(page).toBe(100);
    expect(next).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
  });

  it('sends readiness to the assigned rental endpoint', () => {
    service.acknowledge('rental-1', 'Alat siap di lokasi.');
    expect(api.patch).toHaveBeenCalledWith('/rentals/rental-1/acknowledge', {
      note: 'Alat siap di lokasi.',
    });
  });

  it('invalidates wallet state only after an accepted schedule change succeeds', async () => {
    const finance = TestBed.inject(FinanceApiService);
    api.patch.mockReturnValue(of({ id: 'change-1' } as RentalChangeRequest));
    await firstValueFrom(service.answerChange('rental-1', 'change-1', 'reject'));
    expect(finance.walletRevision()).toBe(0);
    await firstValueFrom(service.answerChange('rental-1', 'change-1', 'accept'));
    expect(finance.walletRevision()).toBe(1);
    api.patch.mockReturnValue(throwError(() => new Error('Insufficient balance')));
    await expect(
      firstValueFrom(service.answerChange('rental-1', 'change-1', 'accept')),
    ).rejects.toThrow();
    expect(finance.walletRevision()).toBe(1);
  });

  it('serializes category and dynamic attribute filters for the rental catalog', () => {
    const attributeFilters: CatalogAttributeFilter[] = [
      {
        categoryAttributeId: 'c1000000-0000-4000-8000-000000000001',
        min: 20,
        max: 80,
      },
      {
        categoryAttributeId: 'c1000000-0000-4000-8000-000000000002',
        value: 'SECURE',
      },
    ];

    service.listCatalogAssets({
      categoryId: 'c0000000-0000-4000-8000-000000000001',
      attributeFilters,
    });

    const requestPath = api.get.mock.calls.at(-1)![0] as string;
    const requestUrl = new URL(requestPath, 'http://localhost');

    expect(requestUrl.pathname).toBe('/assets');
    expect(requestUrl.searchParams.get('status')).toBe('ACTIVE');
    expect(requestUrl.searchParams.get('limit')).toBe('100');
    expect(requestUrl.searchParams.get('categoryId')).toBe('c0000000-0000-4000-8000-000000000001');
    expect(JSON.parse(requestUrl.searchParams.get('attributeFilters') || '[]')).toEqual(
      attributeFilters,
    );
  });

  it('serializes server-side catalog pagination, search, filters, and sorting', () => {
    const attributeFilters: CatalogAttributeFilter[] = [
      {
        categoryAttributeId: 'c1000000-0000-4000-8000-000000000001',
        min: 20,
      },
    ];

    service.listCatalog({
      query: 'meeting room',
      categoryId: 'c0000000-0000-4000-8000-000000000001',
      attributeFilters,
      startFrom: '2030-01-01T00:00:00.000Z',
      maxPrice: 2_000_000,
      sort: 'PRICE_ASC',
      page: 2,
      limit: 6,
    });

    const requestPath = api.get.mock.calls.at(-1)![0] as string;
    const requestUrl = new URL(requestPath, 'http://localhost');

    expect(requestUrl.pathname).toBe('/rentals/catalog');
    expect(requestUrl.searchParams.get('q')).toBe('meeting room');
    expect(requestUrl.searchParams.get('page')).toBe('2');
    expect(requestUrl.searchParams.get('limit')).toBe('6');
    expect(requestUrl.searchParams.get('sort')).toBe('PRICE_ASC');
    expect(requestUrl.searchParams.get('maxPrice')).toBe('2000000');
    expect(JSON.parse(requestUrl.searchParams.get('attributeFilters') || '[]')).toEqual(
      attributeFilters,
    );
  });
});
