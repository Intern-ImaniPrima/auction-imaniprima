import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { AdminMarketplaceApiService } from './admin-marketplace-api.service';
import { ApiClientService } from './api-client.service';

describe('AdminMarketplaceApiService', () => {
  let service: AdminMarketplaceApiService;
  let api: { [K in 'get' | 'post' | 'patch' | 'delete']: jest.Mock<ApiClientService[K]> };

  beforeEach(() => {
    api = {
      get: jest.fn<ApiClientService['get']>(),
      post: jest.fn<ApiClientService['post']>(),
      patch: jest.fn<ApiClientService['patch']>(),
      delete: jest.fn<ApiClientService['delete']>(),
    };
    api.get.mockReturnValue(of({}));
    api.post.mockReturnValue(of({}));
    api.patch.mockReturnValue(of({}));
    api.delete.mockReturnValue(of({ removed: true, id: 'attribute-1' }));

    TestBed.configureTestingModule({
      providers: [AdminMarketplaceApiService, { provide: ApiClientService, useValue: api }],
    });
    service = TestBed.inject(AdminMarketplaceApiService);
  });

  it('loads the global config and categories with attribute slots', () => {
    service.getConfig();
    service.listCategories();

    expect(api.get).toHaveBeenCalledWith('/marketplace-config');
    expect(api.get).toHaveBeenCalledWith('/categories?includeAttributes=true&limit=100');
  });

  it('updates only the submitted marketplace policy fields', () => {
    service.updateConfig({
      listingApprovalRequired: false,
      buyerKycThresholdAmount: 5000000,
    });

    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(api.patch).toHaveBeenCalledWith('/marketplace-config', {
      listingApprovalRequired: false,
      buyerKycThresholdAmount: 5000000,
    });
  });

  it('creates and updates category attribute slots through category-scoped endpoints', () => {
    service.createCategoryAttribute('category-1', {
      attributeTypeId: 'type-1',
      label: 'Kapasitas',
      isRequired: true,
      isFilterable: true,
      sortOrder: 0,
      validation: { min: 1 },
    });
    service.updateCategoryAttribute('category-1', 'attribute-1', {
      label: 'Kapasitas maksimum',
      isRequired: true,
      isFilterable: true,
      sortOrder: 1,
      validation: { min: 1 },
    });

    expect(api.post).toHaveBeenCalledWith('/categories/category-1/attributes', {
      attributeTypeId: 'type-1',
      label: 'Kapasitas',
      isRequired: true,
      isFilterable: true,
      sortOrder: 0,
      validation: { min: 1 },
    });
    expect(api.patch).toHaveBeenCalledWith('/categories/category-1/attributes/attribute-1', {
      label: 'Kapasitas maksimum',
      isRequired: true,
      isFilterable: true,
      sortOrder: 1,
      validation: { min: 1 },
    });
  });

  it('removes a category attribute using an authenticated DELETE request', () => {
    service.removeCategoryAttribute('category-1', 'attribute-1');

    expect(api.delete).toHaveBeenCalledTimes(1);
    expect(api.delete).toHaveBeenCalledWith('/categories/category-1/attributes/attribute-1');
  });
});
