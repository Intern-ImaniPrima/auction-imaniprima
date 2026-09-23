import { TestBed } from '@angular/core/testing';

import { ApiClientService } from './api-client.service';
import {
  CreateAvailabilityPayload,
  CreateListingPayload,
  SellerApiService,
  UpdateAvailabilityPayload,
} from './seller-api.service';

describe('SellerApiService', () => {
  let service: SellerApiService;
  let api: jasmine.SpyObj<ApiClientService>;

  beforeEach(() => {
    api = jasmine.createSpyObj<ApiClientService>('ApiClientService', [
      'get',
      'post',
      'patch',
      'delete',
    ]);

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

    expect(api.get).toHaveBeenCalledOnceWith(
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
    const uploadCall = api.post.calls.mostRecent();
    const body = uploadCall.args[1] as FormData;
    service.reorderListingImages('listing-1', ['media-2', 'media-1']);
    service.removeListingImage('listing-1', 'media-1');

    expect(uploadCall.args[0]).toBe('/assets/listing-1/media');
    expect(body.get('image')).toBe(file);
    expect(api.patch).toHaveBeenCalledWith('/assets/listing-1/media/order', {
      mediaIds: ['media-2', 'media-1'],
    });
    expect(api.delete).toHaveBeenCalledWith('/assets/listing-1/media/media-1');
  });
});
