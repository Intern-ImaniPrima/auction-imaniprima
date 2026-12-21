import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, expand, reduce, throwError } from 'rxjs';

import { ApiClientService } from './api-client.service';
import { RegionAddress } from './region-address';
import {
  Asset,
  AssetStatus,
  AssetType,
  Availability,
  AvailabilityStatus,
  Category,
  ListingLocationMode,
  MapPoint,
  PageResult,
  OperatingHours,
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
  purpose?: 'LISTING' | 'INVENTORY';
  name: string;
  description?: string | null;
  categoryId: string;
  assetType: AssetType;
  baseLocation: string;
  address?: RegionAddress;
  /** Omitted on create means FIXED; omitted on update keeps the current mode. */
  locationMode?: ListingLocationMode;
  trackingMode?: import('./models').ListingTrackingMode;
  /** null removes the pin; omitted on update keeps it. */
  mapPoint?: MapPoint | null;
  defaultPriceAmount?: number;
  // Simulated deposit per unit; 0 removes it.
  depositAmount?: number;
  serviceArea?: string | null;
  capacityValue?: number;
  capacityUnit?: string;
  totalQuantity?: number;
  bufferBeforeMinutes?: number;
  bufferAfterMinutes?: number;
  terms?: string[];
  attributeValues: ListingAttributePayload[];
}

export type UpdateListingPayload = Partial<Omit<CreateListingPayload, 'purpose'>>;

export interface CreateAvailabilityPayload {
  operatingHours?: OperatingHours | null;
  startAt: string;
  endAt: string;
  status?: Extract<AvailabilityStatus, 'AVAILABLE' | 'BLOCKED'>;
  priceAmount?: number;
  currency?: string;
  notes?: string;
}

export interface UpdateAvailabilityPayload {
  operatingHours?: OperatingHours | null;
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
  getBookingPolicy(): Observable<import('./models').BookingPolicy> {
    return this.api.get<import('./models').BookingPolicy>('/meta/booking-policy');
  }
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

  listBidResources(categoryId?: string, includeUnpublished = false): Observable<Asset[]> {
    const fetchPage = (page: number) =>
      this.api.get<PageResult<Asset>>(
        `/assets/me?limit=100&page=${page}${categoryId ? '&categoryId=' + encodeURIComponent(categoryId) : ''}`,
      );
    return fetchPage(1).pipe(
      expand((result) => {
        if (result.meta.page >= result.meta.totalPages) return EMPTY;
        if (result.meta.page >= 100)
          return throwError(() => new Error('Jumlah aset melampaui batas pemuatan.'));
        return fetchPage(result.meta.page + 1);
      }, 1),
      reduce(
        (assets, result) => [
          ...assets,
          ...result.items.filter((asset) =>
            includeUnpublished
              ? asset.status !== 'ARCHIVED'
              : ['ACTIVE', 'INVENTORY'].includes(asset.status),
          ),
        ],
        [] as Asset[],
      ),
    );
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

  listAvailableSlots(assetId: string): Observable<Availability[]> {
    return this.listCalendarSlots(assetId, 'AVAILABLE');
  }

  listCalendarSlots(assetId: string, status?: AvailabilityStatus): Observable<Availability[]> {
    const fetchPage = (page: number) =>
      this.api.get<PageResult<Availability>>(
        `/assets/${assetId}/availabilities?${status ? 'status=' + status + '&' : ''}limit=100&page=${page}`,
      );

    return fetchPage(1).pipe(
      expand((result) => {
        if (result.meta.page >= result.meta.totalPages) return EMPTY;
        if (result.meta.page >= 100) {
          return throwError(() => new Error('Jumlah halaman jadwal melampaui batas pemuatan.'));
        }
        return fetchPage(result.meta.page + 1);
      }, 1),
      reduce((slots, result) => [...slots, ...result.items], [] as Availability[]),
    );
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
