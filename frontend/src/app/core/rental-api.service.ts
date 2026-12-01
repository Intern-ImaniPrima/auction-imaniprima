import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, expand, map, reduce, throwError, tap } from 'rxjs';
import { FinanceApiService } from './finance-api.service';

import { ApiClientService } from './api-client.service';
import {
  Asset,
  AssetType,
  Availability,
  PageResult,
  RentalChangeRequest,
  RentalOrder,
} from './models';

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
  bookingStartAt?: string;
  bookingEndAt?: string;
  quantity?: number;
  query?: string;
  categoryId?: string;
  attributeFilters?: CatalogAttributeFilter[];
  startFrom?: string;
  startTo?: string;
  minPrice?: number;
  maxPrice?: number;
  // Province codes of the listing address, filtered on the server.
  provinceCodes?: string[];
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
  // Listings per province with every other filter applied, but not the province choice.
  provinceCounts?: Record<string, number>;
  // Cheapest rate per matching listing, ignoring the price choice, for the price histogram.
  listingPrices?: number[];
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
  usageAddress?: import('./region-address').RegionAddress;
  availabilityId: string;
  startAt: string;
  endAt: string;
  quantity?: number;
  notes?: string;
}

export interface ProposeRentalChangePayload {
  startAt: string;
  endAt: string;
  note?: string;
}

export interface RentalChangeList {
  rental: RentalOrder;
  items: RentalChangeRequest[];
}

@Injectable({
  providedIn: 'root',
})
export class RentalApiService {
  getBookingPolicy(): Observable<import('./models').BookingPolicy> {
    return this.api.get<import('./models').BookingPolicy>('/meta/booking-policy');
  }
  private readonly api = inject(ApiClientService);
  private readonly finance = inject(FinanceApiService);

  listMine(): Observable<PageResult<RentalOrder>> {
    return this.api.get<PageResult<RentalOrder>>('/rentals/me?limit=20');
  }

  getAsset(id: string, publicView = false): Observable<Asset> {
    return this.api.get<Asset>(`${publicView ? '/public/listings' : '/assets'}/${id}`);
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

  listCatalog(
    filters: RentalCatalogFilters = {},
    publicView = false,
  ): Observable<RentalCatalogPage> {
    const params = new URLSearchParams({
      page: String(filters.page || 1),
      limit: String(filters.limit || 6),
      sort: filters.sort || 'SOONEST',
    });

    if (filters.query) params.set('q', filters.query);
    if (filters.bookingStartAt) params.set('bookingStartAt', filters.bookingStartAt);
    if (filters.bookingEndAt) params.set('bookingEndAt', filters.bookingEndAt);
    if (filters.quantity !== undefined) params.set('quantity', String(filters.quantity));
    if (filters.categoryId) params.set('categoryId', filters.categoryId);
    if (filters.attributeFilters?.length) {
      params.set('attributeFilters', JSON.stringify(filters.attributeFilters));
    }
    if (filters.startFrom) params.set('startFrom', filters.startFrom);
    if (filters.startTo) params.set('startTo', filters.startTo);
    if (filters.minPrice !== undefined) params.set('minPrice', String(filters.minPrice));
    if (filters.maxPrice !== undefined) params.set('maxPrice', String(filters.maxPrice));
    if (filters.provinceCodes?.length) params.set('provinceCodes', filters.provinceCodes.join(','));

    return this.api.get<RentalCatalogPage>(
      `${publicView ? '/public/catalog' : '/rentals/catalog'}?${params.toString()}`,
    );
  }

  listAssetAvailabilities(
    assetId: string,
    publicView = false,
  ): Observable<PageResult<Availability>> {
    const fetchPage = (page: number) =>
      this.api.get<PageResult<Availability>>(
        `${publicView ? '/public/listings' : '/assets'}/${assetId}/availabilities?view=calendar&limit=100&page=${page}`,
      );
    return fetchPage(1).pipe(
      expand((result) => {
        if (result.meta.page >= result.meta.totalPages) return EMPTY;
        if (result.meta.page >= 100)
          return throwError(() => new Error('Jumlah halaman jadwal melampaui batas pemuatan.'));
        return fetchPage(result.meta.page + 1);
      }, 1),
      reduce((slots, result) => [...slots, ...result.items], [] as Availability[]),
      map((items) => ({
        items,
        meta: {
          page: 1,
          limit: items.length,
          total: items.length,
          totalPages: items.length ? 1 : 0,
        },
      })),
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

  acknowledge(id: string, note: string, trackingUnitIds?: string[]): Observable<RentalOrder> {
    return this.api.patch<RentalOrder>(`/rentals/${id}/acknowledge`, {
      note,
      ...(trackingUnitIds ? { trackingUnitIds } : {}),
    });
  }

  listChanges(id: string): Observable<RentalChangeList> {
    return this.api.get<RentalChangeList>(`/rentals/${id}/change-requests`);
  }

  proposeChange(id: string, payload: ProposeRentalChangePayload): Observable<RentalChangeRequest> {
    return this.api.post<RentalChangeRequest>(`/rentals/${id}/change-requests`, payload);
  }

  answerChange(
    id: string,
    requestId: string,
    action: 'accept' | 'reject' | 'withdraw',
    note?: string,
  ): Observable<RentalChangeRequest> {
    return this.api
      .patch<RentalChangeRequest>(
        `/rentals/${id}/change-requests/${requestId}/${action}`,
        note ? { note } : {},
      )
      .pipe(
        tap(() => {
          if (action === 'accept') this.finance.invalidateWallet();
        }),
      );
  }
}
