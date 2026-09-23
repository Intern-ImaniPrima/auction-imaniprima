import { TestBed } from '@angular/core/testing';

import { ApiClientService } from './api-client.service';
import {
  CatalogAttributeFilter,
  CreateRentalPayload,
  RentalApiService,
} from './rental-api.service';

describe('RentalApiService', () => {
  let service: RentalApiService;
  let api: jasmine.SpyObj<ApiClientService>;

  beforeEach(() => {
    api = jasmine.createSpyObj<ApiClientService>('ApiClientService', ['get', 'post', 'patch']);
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

    expect(api.post).toHaveBeenCalledOnceWith('/rentals', payload);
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

    const requestPath = api.get.calls.mostRecent().args[0] as string;
    const requestUrl = new URL(requestPath, 'http://localhost');

    expect(requestUrl.pathname).toBe('/assets');
    expect(requestUrl.searchParams.get('status')).toBe('ACTIVE');
    expect(requestUrl.searchParams.get('limit')).toBe('100');
    expect(requestUrl.searchParams.get('categoryId')).toBe('c0000000-0000-4000-8000-000000000001');
    expect(JSON.parse(requestUrl.searchParams.get('attributeFilters') || '[]')).toEqual(
      attributeFilters,
    );
  });
});
