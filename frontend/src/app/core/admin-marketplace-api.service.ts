import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import {
  AttributeType,
  Category,
  CategoryAttribute,
  CategoryStatus,
  MarketplaceConfig,
  MarketplaceMode,
  PageResult,
  PaymentSimulationMode,
} from './models';
import { ApiClientService } from './api-client.service';

export interface MarketplaceConfigUpdate {
  listingApprovalRequired?: boolean;
  sellerKybRequired?: boolean;
  buyerKycRequired?: boolean;
  buyerKycThresholdAmount?: number | null;
  marketplaceMode?: MarketplaceMode;
  defaultCurrency?: string;
  paymentSimulationMode?: PaymentSimulationMode;
}

export interface CategoryCreatePayload {
  name: string;
  slug?: string;
  description?: string | null;
  durationUnit: string;
  trackingEnabled?: boolean;
}

export interface CategoryUpdatePayload {
  name?: string;
  slug?: string;
  description?: string | null;
  durationUnit?: string;
  trackingEnabled?: boolean;
  status?: CategoryStatus;
}

export interface CategoryAttributeCreatePayload {
  attributeTypeId: string;
  label: string;
  isRequired: boolean;
  isFilterable: boolean;
  options?: Record<string, unknown> | null;
  validation?: Record<string, unknown> | null;
  sortOrder?: number;
}

export type CategoryAttributeUpdatePayload = Partial<
  Omit<CategoryAttributeCreatePayload, 'attributeTypeId'>
> & {
  isActive?: boolean;
};

@Injectable({
  providedIn: 'root',
})
export class AdminMarketplaceApiService {
  private readonly api = inject(ApiClientService);

  getConfig(): Observable<MarketplaceConfig> {
    return this.api.get<MarketplaceConfig>('/marketplace-config');
  }

  updateConfig(payload: MarketplaceConfigUpdate): Observable<MarketplaceConfig> {
    return this.api.patch<MarketplaceConfig>('/marketplace-config', payload);
  }

  listCategories(status?: CategoryStatus): Observable<PageResult<Category>> {
    const query = new URLSearchParams({
      includeAttributes: 'true',
      limit: '100',
    });

    if (status) {
      query.set('status', status);
    }

    return this.api.get<PageResult<Category>>(`/categories?${query.toString()}`);
  }

  createCategory(payload: CategoryCreatePayload): Observable<Category> {
    return this.api.post<Category>('/categories', payload);
  }

  updateCategory(id: string, payload: CategoryUpdatePayload): Observable<Category> {
    return this.api.patch<Category>(`/categories/${id}`, payload);
  }

  archiveCategory(id: string): Observable<Category> {
    return this.api.patch<Category>(`/categories/${id}/archive`);
  }

  listAttributeTypes(activeOnly = true): Observable<AttributeType[]> {
    return this.api.get<AttributeType[]>(`/attribute-types?isActive=${activeOnly}`);
  }

  createCategoryAttribute(
    categoryId: string,
    payload: CategoryAttributeCreatePayload,
  ): Observable<CategoryAttribute> {
    return this.api.post<CategoryAttribute>(`/categories/${categoryId}/attributes`, payload);
  }

  updateCategoryAttribute(
    categoryId: string,
    attributeId: string,
    payload: CategoryAttributeUpdatePayload,
  ): Observable<CategoryAttribute> {
    return this.api.patch<CategoryAttribute>(
      `/categories/${categoryId}/attributes/${attributeId}`,
      payload,
    );
  }

  removeCategoryAttribute(
    categoryId: string,
    attributeId: string,
  ): Observable<{ removed: boolean; id: string }> {
    return this.api.delete<{ removed: boolean; id: string }>(
      `/categories/${categoryId}/attributes/${attributeId}`,
    );
  }
}
