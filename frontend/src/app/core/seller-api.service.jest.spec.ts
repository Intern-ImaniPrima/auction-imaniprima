import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { ApiClientService } from './api-client.service';
import { Availability, PageResult } from './models';
import {
  CreateAvailabilityPayload,
  CreateListingPayload,
  SellerApiService,
  UpdateAvailabilityPayload,
} from './seller-api.service';

describe('SellerApiService', () => {
  let service: SellerApiService;
  let api: { [K in 'get' | 'post' | 'patch' | 'delete']: jest.Mock<ApiClientService[K]> };

  beforeEach(() => {
    api = {
      get: jest.fn<ApiClientService['get']>(),
      post: jest.fn<ApiClientService['post']>(),
      patch: jest.fn<ApiClientService['patch']>(),
      delete: jest.fn<ApiClientService['delete']>(),
    };

    TestBed.configureTestingModule({
      providers: [SellerApiService, { provide: ApiClientService, useValue: api }],
    });

    service = TestBed.inject(SellerApiService);
  });

  it('builds seller listing filters into the request query', () => {
    service.listMyListings({
      limit: 25,
      status: 'ACTIVE',
      categoryId: 'category-1',
      assetType: 'OTHER',
    });

    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith(
      '/assets/me?limit=25&status=ACTIVE&categoryId=category-1&assetType=OTHER',
    );
  });

  it('uses the listing lifecycle endpoints and preserves the create payload', () => {
    const payload: CreateListingPayload = {
      name: 'Ruang Rapat Jakarta',
      description: 'Ruang rapat untuk penggunaan harian.',
      categoryId: 'category-1',
      assetType: 'OTHER',
      baseLocation: 'Jakarta Pusat',
      attributeValues: [{ categoryAttributeId: 'attribute-1', value: 20 }],
    };

    service.createListing(payload);
    service.updateListing('listing-1', { name: 'Ruang Rapat Diperbarui' });
    service.submitListing('listing-1');
    service.deactivateListing('listing-1');
    service.archiveListing('listing-1');

    expect(api.post).toHaveBeenCalledWith('/assets', payload);
    expect(api.patch).toHaveBeenCalledWith('/assets/listing-1', {
      name: 'Ruang Rapat Diperbarui',
    });
    expect(api.patch).toHaveBeenCalledWith('/assets/listing-1/submit');
    expect(api.patch).toHaveBeenCalledWith('/assets/listing-1/deactivate');
    expect(api.patch).toHaveBeenCalledWith('/assets/listing-1/archive');
  });

  it('uses category and availability endpoints with the original schedule payload', () => {
    const payload: CreateAvailabilityPayload = {
      startAt: '2026-07-20T01:00:00.000Z',
      endAt: '2026-07-20T09:00:00.000Z',
      status: 'AVAILABLE',
      priceAmount: 750000,
      currency: 'IDR',
      notes: 'Tersedia pada jam operasional.',
    };
    const updatePayload: UpdateAvailabilityPayload = {
      priceAmount: 800000,
      status: 'BLOCKED',
    };

    service.listCategories();
    service.listAvailabilities('listing-1');
    service.createAvailability('listing-1', payload);
    service.updateAvailability('listing-1', 'availability-1', updatePayload);
    service.cancelAvailability('listing-1', 'availability-1');

    expect(api.get).toHaveBeenCalledWith('/categories?includeAttributes=true&limit=100');
    expect(api.get).toHaveBeenCalledWith('/assets/listing-1/availabilities?limit=100');
    expect(api.post).toHaveBeenCalledWith('/assets/listing-1/availabilities', payload);
    expect(api.patch).toHaveBeenCalledWith(
      '/assets/listing-1/availabilities/availability-1',
      updatePayload,
    );
    expect(api.patch).toHaveBeenCalledWith(
      '/assets/listing-1/availabilities/availability-1/cancel',
    );
  });

  it('uploads, reorders, and removes listing media through the listing resource', () => {
    const file = new File(['image'], 'listing.png', { type: 'image/png' });

    service.uploadListingImage('listing-1', file);
    const uploadCall = api.post.mock.calls.at(-1)!;
    const body = uploadCall[1] as FormData;
    service.reorderListingImages('listing-1', ['media-2', 'media-1']);
    service.removeListingImage('listing-1', 'media-1');

    expect(uploadCall[0]).toBe('/assets/listing-1/media');
    expect(body.get('image')).toBe(file);
    expect(api.patch).toHaveBeenCalledWith('/assets/listing-1/media/order', {
      mediaIds: ['media-2', 'media-1'],
    });
    expect(api.delete).toHaveBeenCalledWith('/assets/listing-1/media/media-1');
  });

  function slotsPage(page: number, totalPages: number): PageResult<Availability> {
    return {
      items: [{ id: `slot-${page}`, status: 'AVAILABLE' } as Availability],
      meta: { page, limit: 100, total: totalPages * 100, totalPages },
    };
  }

  it('loads every available schedule page before emitting matching slots', () => {
    api.get
      .mockReturnValueOnce(of(slotsPage(1, 3)))
      .mockReturnValueOnce(of(slotsPage(2, 3)))
      .mockReturnValueOnce(of(slotsPage(3, 3)));
    const emitted: Availability[][] = [];

    service.listAvailableSlots('listing-1').subscribe((slots) => emitted.push(slots));

    expect(emitted.length).toBe(1);
    expect(emitted[0].map((slot) => slot.id)).toEqual(['slot-1', 'slot-2', 'slot-3']);
    expect(api.get.mock.calls).toEqual([
      ['/assets/listing-1/availabilities?status=AVAILABLE&limit=100&page=1'],
      ['/assets/listing-1/availabilities?status=AVAILABLE&limit=100&page=2'],
      ['/assets/listing-1/availabilities?status=AVAILABLE&limit=100&page=3'],
    ]);
  });

  it('stops after a single or empty schedule page', () => {
    api.get.mockReturnValue(of({ ...slotsPage(1, 0), items: [] }));
    let slots: Availability[] | undefined;

    service.listAvailableSlots('listing-1').subscribe((result) => (slots = result));

    expect(slots).toEqual([]);
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it('does not emit incomplete schedules if a later page fails', () => {
    api.get
      .mockReturnValueOnce(of(slotsPage(1, 2)))
      .mockReturnValueOnce(throwError(() => new Error('Unavailable')));
    const next = jest.fn().mockName('next');
    const error = jest.fn().mockName('error');

    service.listAvailableSlots('listing-1').subscribe({ next, error });

    expect(next).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
  });

  it('fails explicitly instead of silently truncating excessive schedule pages', () => {
    let page = 0;
    api.get.mockImplementation(<T>() => of(slotsPage(++page, 101) as T));
    const next = jest.fn().mockName('next');
    const error = jest.fn().mockName('error');

    service.listAvailableSlots('listing-1').subscribe({ next, error });

    expect(api.get).toHaveBeenCalledTimes(100);
    expect(next).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
  });
});
