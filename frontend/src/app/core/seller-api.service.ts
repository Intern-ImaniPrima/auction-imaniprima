import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { ApiClientService } from './api-client.service';
import {
  Asset,
  AssetStatus,
  AssetType,
  Availability,
  AvailabilityStatus,
  Category,
  PageResult,
} from './models';

export interface SellerListingFilters {
  status?: AssetStatus;
  categoryId?: string;
  assetType?: AssetType;
  limit?: number;
}

export interface ListingAttributePayload {
  categoryAttributeId: string;
  value: unknown;
}

export interface CreateListingPayload {
  name: string;
  description?: string;
  categoryId: string;
  assetType: AssetType;
  baseLocation: string;
  serviceArea?: string;
  capacityValue?: number;
  capacityUnit?: string;
  terms?: string[];
  attributeValues: ListingAttributePayload[];
}

export type UpdateListingPayload = Partial<CreateListingPayload>;

export interface CreateAvailabilityPayload {
  startAt: string;
  endAt: string;
  status?: Extract<AvailabilityStatus, 'AVAILABLE' | 'BLOCKED'>;
  priceAmount?: number;
  currency?: string;
  notes?: string;
}

export interface UpdateAvailabilityPayload {
  startAt?: string;
  endAt?: string;
  status?: AvailabilityStatus;
  priceAmount?: number;
  currency?: string;
  notes?: string | null;
}

@Injectable({
  providedIn: 'root',
})
export class SellerApiService {
  private readonly api = inject(ApiClientService);

  listMyListings(filters: SellerListingFilters = {}): Observable<PageResult<Asset>> {
    const params = new URLSearchParams({ limit: String(filters.limit || 100) });

    if (filters.status) params.set('status', filters.status);
    if (filters.categoryId) params.set('categoryId', filters.categoryId);
    if (filters.assetType) params.set('assetType', filters.assetType);

    return this.api.get<PageResult<Asset>>(`/assets/me?${params.toString()}`);
  }

  getListing(id: string): Observable<Asset> {
    return this.api.get<Asset>(`/assets/${id}`);
  }

  createListing(payload: CreateListingPayload): Observable<Asset> {
    return this.api.post<Asset>('/assets', payload);
  }

  updateListing(id: string, payload: UpdateListingPayload): Observable<Asset> {
    return this.api.patch<Asset>(`/assets/${id}`, payload);
  }

  submitListing(id: string): Observable<Asset> {
    return this.api.patch<Asset>(`/assets/${id}/submit`);
  }

  deactivateListing(id: string): Observable<Asset> {
    return this.api.patch<Asset>(`/assets/${id}/deactivate`);
  }

  archiveListing(id: string): Observable<Asset> {
    return this.api.patch<Asset>(`/assets/${id}/archive`);
  }

  uploadListingImage(id: string, file: File): Observable<Asset> {
    const body = new FormData();
    body.append('image', file);
    return this.api.post<Asset>(`/assets/${id}/media`, body);
  }

  removeListingImage(id: string, mediaId: string): Observable<Asset> {
    return this.api.delete<Asset>(`/assets/${id}/media/${mediaId}`);
  }

  reorderListingImages(id: string, mediaIds: string[]): Observable<Asset> {
    return this.api.patch<Asset>(`/assets/${id}/media/order`, { mediaIds });
  }

  listCategories(): Observable<PageResult<Category>> {
    return this.api.get<PageResult<Category>>('/categories?includeAttributes=true&limit=100');
  }

  listAvailabilities(assetId: string): Observable<PageResult<Availability>> {
    return this.api.get<PageResult<Availability>>(`/assets/${assetId}/availabilities?limit=100`);
  }

  createAvailability(
    assetId: string,
    payload: CreateAvailabilityPayload,
  ): Observable<Availability> {
    return this.api.post<Availability>(`/assets/${assetId}/availabilities`, payload);
  }

  updateAvailability(
    assetId: string,
    availabilityId: string,
    payload: UpdateAvailabilityPayload,
  ): Observable<Availability> {
    return this.api.patch<Availability>(
      `/assets/${assetId}/availabilities/${availabilityId}`,
      payload,
    );
  }

  cancelAvailability(assetId: string, availabilityId: string): Observable<Availability> {
    return this.api.patch<Availability>(
      `/assets/${assetId}/availabilities/${availabilityId}/cancel`,
    );
  }
}
