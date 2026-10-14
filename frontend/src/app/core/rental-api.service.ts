import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { ApiClientService } from './api-client.service';
import { Asset, AssetType, Availability, PageResult, RentalOrder } from './models';

export interface CatalogAttributeFilter {
  categoryAttributeId: string;
  value?: unknown;
  text?: string;
  number?: number;
  min?: number;
  max?: number;
  boolean?: boolean;
}

export interface CatalogAssetFilters {
  categoryId?: string;
  attributeFilters?: CatalogAttributeFilter[];
  limit?: number;
}

export type RentalCatalogSort = 'SOONEST' | 'PRICE_ASC' | 'PRICE_DESC';

export interface RentalCatalogFilters {
  query?: string;
  categoryId?: string;
  attributeFilters?: CatalogAttributeFilter[];
  startFrom?: string;
  startTo?: string;
  minPrice?: number;
  maxPrice?: number;
  sort?: RentalCatalogSort;
  page?: number;
  limit?: number;
}

export interface RentalCatalogListing {
  asset: Asset;
  slots: Availability[];
}

export interface RentalCatalogFacets {
  availableSlotCount: number;
  verifiedListingCount: number;
  locationCount: number;
  categoryCounts: Record<string, number>;
}

export interface RentalCatalogPage extends PageResult<RentalCatalogListing> {
  facets: RentalCatalogFacets;
}

export interface AvailableSlotFilters {
  assetType?: AssetType;
  location?: string;
  startFrom?: string;
  startTo?: string;
  minPrice?: number;
  maxPrice?: number;
  limit?: number;
}

export interface CreateRentalPayload {
  availabilityId: string;
  startAt: string;
  endAt: string;
  notes?: string;
}

@Injectable({
  providedIn: 'root',
})
export class RentalApiService {
  private readonly api = inject(ApiClientService);

  listMine(): Observable<PageResult<RentalOrder>> {
    return this.api.get<PageResult<RentalOrder>>('/rentals/me?limit=20');
  }

  getAsset(id: string): Observable<Asset> {
    return this.api.get<Asset>(`/assets/${id}`);
  }

  listCatalogAssets(filters: CatalogAssetFilters = {}): Observable<PageResult<Asset>> {
    const params = new URLSearchParams({
      limit: String(filters.limit || 100),
      status: 'ACTIVE',
    });

    if (filters.categoryId) params.set('categoryId', filters.categoryId);
    if (filters.attributeFilters?.length) {
      params.set('attributeFilters', JSON.stringify(filters.attributeFilters));
    }

    return this.api.get<PageResult<Asset>>(`/assets?${params.toString()}`);
  }

  listCatalog(filters: RentalCatalogFilters = {}): Observable<RentalCatalogPage> {
    const params = new URLSearchParams({
      page: String(filters.page || 1),
      limit: String(filters.limit || 6),
      sort: filters.sort || 'SOONEST',
    });

    if (filters.query) params.set('q', filters.query);
    if (filters.categoryId) params.set('categoryId', filters.categoryId);
    if (filters.attributeFilters?.length) {
      params.set('attributeFilters', JSON.stringify(filters.attributeFilters));
    }
    if (filters.startFrom) params.set('startFrom', filters.startFrom);
    if (filters.startTo) params.set('startTo', filters.startTo);
    if (filters.minPrice !== undefined) params.set('minPrice', String(filters.minPrice));
    if (filters.maxPrice !== undefined) params.set('maxPrice', String(filters.maxPrice));

    return this.api.get<RentalCatalogPage>(`/rentals/catalog?${params.toString()}`);
  }

  listAssetAvailabilities(assetId: string): Observable<PageResult<Availability>> {
    return this.api.get<PageResult<Availability>>(
      `/assets/${assetId}/availabilities?view=calendar&limit=100`,
    );
  }

  getRental(id: string): Observable<RentalOrder> {
    return this.api.get<RentalOrder>(`/rentals/${id}`);
  }

  listAvailableSlots(filters: AvailableSlotFilters = {}): Observable<PageResult<Availability>> {
    const params = new URLSearchParams();
    const limit = filters.limit || 50;

    params.set('limit', String(limit));

    if (filters.assetType) params.set('assetType', filters.assetType);
    if (filters.location) params.set('location', filters.location);
    if (filters.startFrom) params.set('startFrom', filters.startFrom);
    if (filters.startTo) params.set('startTo', filters.startTo);
    if (filters.minPrice !== undefined) params.set('minPrice', String(filters.minPrice));
    if (filters.maxPrice !== undefined) params.set('maxPrice', String(filters.maxPrice));

    return this.api.get<PageResult<Availability>>(`/rentals/available-slots?${params.toString()}`);
  }

  create(payload: CreateRentalPayload): Observable<RentalOrder> {
    return this.api.post<RentalOrder>('/rentals', payload);
  }

  cancel(id: string): Observable<RentalOrder> {
    return this.api.patch<RentalOrder>(`/rentals/${id}/cancel`);
  }

  acknowledge(id: string, note: string): Observable<RentalOrder> {
    return this.api.patch<RentalOrder>(`/rentals/${id}/acknowledge`, { note });
  }
}
