import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, expand, reduce, throwError } from 'rxjs';

import {
  AllocationPreview,
  AllocationSelection,
  AssetType,
  Auction,
  AuctionStatus,
  AuctionType,
  Bid,
  BidPriceBasis,
  BidStatus,
  BookingPolicy,
  Category,
  OrderGroup,
  PageResult,
  ReverseFulfillmentMode,
  ServiceRequest,
  ServiceRequestStatus,
} from './models';
import { ApiClientService } from './api-client.service';
import { RegionAddress } from './region-address';
import { collectPages, collectedPage } from './pagination';
import { map } from 'rxjs';

export interface PublicAuction {
  id: string;
  title: string;
  description: string | null;
  category: { id: string; name: string } | null;
  status: 'OPEN';
  startAt: string;
  endAt: string;
  biddingEndAt: string;
  quantity: number;
  maxQuantity: number | null;
  maxBudget: number | null;
  currency: string;
  area: string | null;
  images: { url: string; alt: string }[];
}

export interface CreateServiceRequestPayload {
  categoryId?: string;
  requestType: AssetType;
  title: string;
  description?: string | null;
  originLocation?: string | null;
  address?: RegionAddress;
  destinationAddress?: RegionAddress;
  destinationLocation?: string | null;
  startAt: string;
  endAt: string;
  maxBudget?: number | null;
  quantity?: number;
  maxQuantity?: number | null;
  fulfillmentMode?: ReverseFulfillmentMode;
  requireMatchingSpecs?: boolean;
  currency: string;
  status?: ServiceRequestStatus;
  requestedAttributeValues?: RequestedAttributePayload[];
}

export interface RequestedAttributePayload {
  categoryAttributeId: string;
  value: unknown;
}

export interface CreateAuctionPayload {
  availabilityId?: string;
  serviceRequestId?: string;
  title: string;
  description?: string | null;
  auctionType: AuctionType;
  startAt: string;
  endAt: string;
  startingPrice: number;
  reservePrice?: number | null;
  bidStepAmount?: number | null;
  currency: string;
}

export interface CreateBidPayload {
  auctionId: string;
  assetId?: string;
  /** Package total; leave out for a PER_UNIT quote. */
  amount?: number;
  priceBasis?: BidPriceBasis;
  /** Price of one unit for the whole schedule, only for PER_UNIT. */
  unitOfferAmount?: number;
  quantity?: number;
  currency: string;
  notes?: string | null;
  offeredStartAt?: string;
  offeredEndAt?: string;
}

export type BuyerRequestWorkspaceStatus =
  'ALL' | 'ACTIVE' | 'HISTORY' | 'BIDDING' | 'SELECTED' | ServiceRequestStatus;

export type BuyerRequestWorkspaceSort = 'UPDATED_DESC' | 'SERVICE_ASC' | 'BUDGET_DESC';

export interface BuyerRequestWorkspaceFilters {
  query?: string;
  statusGroup?: BuyerRequestWorkspaceStatus;
  categoryId?: string;
  sort?: BuyerRequestWorkspaceSort;
  page?: number;
  limit?: number;
}

export interface BuyerRequestWorkspaceFacets {
  all: number;
  active: number;
  drafts: number;
  bidding: number;
  selected: number;
  completed: number;
}

export interface BuyerRequestWorkspacePage extends PageResult<ServiceRequest> {
  facets: BuyerRequestWorkspaceFacets;
}

export type SellerOpportunityFilter = 'ALL' | 'MATCHED' | 'URGENT';
export type SellerOpportunitySort = 'DEADLINE_ASC' | 'BUDGET_DESC' | 'NEWEST';

export interface SellerOpportunityFilters {
  query?: string;
  filter?: SellerOpportunityFilter;
  categoryId?: string;
  sort?: SellerOpportunitySort;
  page?: number;
  limit?: number;
}

export interface SellerOpportunityItem {
  auction: Auction;
  eligibleListingCount: number;
}

export interface SellerOpportunityFacets {
  all: number;
  matched: number;
  urgent: number;
}

export interface SellerOpportunityPage extends PageResult<SellerOpportunityItem> {
  facets: SellerOpportunityFacets;
}

export type SellerBidHistoryFilter = 'ALL' | BidStatus;
export type SellerBidHistorySort = 'NEWEST' | 'OLDEST' | 'AMOUNT_ASC' | 'AMOUNT_DESC';

export interface SellerBidHistoryFilters {
  auctionId?: string;
  query?: string;
  status?: SellerBidHistoryFilter;
  sort?: SellerBidHistorySort;
  page?: number;
  limit?: number;
}

export interface SellerBidHistoryFacets extends Record<BidStatus, number> {
  all: number;
}

export interface SellerBidHistoryPage extends PageResult<Bid> {
  facets: SellerBidHistoryFacets;
}

@Injectable({
  providedIn: 'root',
})
export class MarketApiService {
  getBookingPolicy(): Observable<BookingPolicy> {
    return this.api.get<BookingPolicy>('/meta/booking-policy');
  }
  private readonly api = inject(ApiClientService);

  listAuctions(
    filters: { auctionType?: AuctionType; status?: AuctionStatus } = {},
  ): Observable<PageResult<Auction>> {
    const params = new URLSearchParams({ limit: '50' });

    if (filters.auctionType) params.set('auctionType', filters.auctionType);
    if (filters.status) params.set('status', filters.status);

    return this.api.get<PageResult<Auction>>(`/auctions?${params.toString()}`);
  }

  listMyAuctions(
    filters: { auctionType?: AuctionType; status?: AuctionStatus } = {},
  ): Observable<PageResult<Auction>> {
    const params = new URLSearchParams({ limit: '50' });

    if (filters.auctionType) params.set('auctionType', filters.auctionType);
    if (filters.status) params.set('status', filters.status);

    return this.api.get<PageResult<Auction>>(`/auctions/me?${params.toString()}`);
  }

  listSellerOpportunities(
    filters: SellerOpportunityFilters = {},
  ): Observable<SellerOpportunityPage> {
    const params = new URLSearchParams({
      filter: filters.filter || 'ALL',
      sort: filters.sort || 'DEADLINE_ASC',
      page: String(filters.page || 1),
      limit: String(filters.limit || 6),
    });

    if (filters.query) params.set('q', filters.query);
    if (filters.categoryId) params.set('categoryId', filters.categoryId);

    return this.api.get<SellerOpportunityPage>(`/auctions/opportunities?${params.toString()}`);
  }

  getAuction(id: string): Observable<Auction> {
    return this.api.get<Auction>(`/auctions/${id}`);
  }

  listPublicAuctions(
    filters: { query?: string; categoryId?: string; page?: number } = {},
  ): Observable<PageResult<PublicAuction>> {
    const params = new URLSearchParams({ page: String(filters.page || 1), limit: '12' });
    if (filters.query) params.set('q', filters.query);
    if (filters.categoryId) params.set('categoryId', filters.categoryId);
    return this.api.get<PageResult<PublicAuction>>(`/public/auctions?${params}`);
  }

  getPublicAuction(id: string): Observable<PublicAuction> {
    return this.api.get<PublicAuction>(`/public/auctions/${id}`);
  }

  createAuction(payload: CreateAuctionPayload): Observable<Auction> {
    return this.api.post<Auction>('/auctions', payload);
  }

  publishAuction(id: string): Observable<Auction> {
    return this.api.patch<Auction>(`/auctions/${id}/publish`);
  }

  cancelAuction(id: string): Observable<Auction> {
    return this.api.patch<Auction>(`/auctions/${id}/cancel`);
  }

  closeAuction(id: string): Observable<Auction> {
    return this.api.patch<Auction>(`/auctions/${id}/close`);
  }

  selectAuctionWinner(auctionId: string, bidId: string): Observable<Auction> {
    return this.api.patch<Auction>(`/auctions/${auctionId}/select-winner`, { bidId });
  }

  listCategories(publicView = false): Observable<PageResult<Category>> {
    return collectPages((page) =>
      this.api.get<PageResult<Category>>(
        publicView
          ? `/public/categories?limit=100&page=${page}`
          : `/categories?includeAttributes=true&limit=100&page=${page}`,
      ),
    ).pipe(map(collectedPage));
  }

  listServiceRequests(): Observable<PageResult<ServiceRequest>> {
    return this.api.get<PageResult<ServiceRequest>>('/service-requests?limit=50');
  }

  listMyServiceRequests(): Observable<PageResult<ServiceRequest>> {
    return this.api.get<PageResult<ServiceRequest>>('/service-requests/me?limit=50');
  }

  getServiceRequest(id: string): Observable<ServiceRequest> {
    return this.api.get<ServiceRequest>(`/service-requests/${id}`);
  }

  listMyRequestWorkspace(
    filters: BuyerRequestWorkspaceFilters = {},
  ): Observable<BuyerRequestWorkspacePage> {
    const params = new URLSearchParams({
      statusGroup: filters.statusGroup || 'ALL',
      sort: filters.sort || 'UPDATED_DESC',
      page: String(filters.page || 1),
      limit: String(filters.limit || 6),
    });

    if (filters.query) params.set('q', filters.query);
    if (filters.categoryId) params.set('categoryId', filters.categoryId);

    return this.api.get<BuyerRequestWorkspacePage>(
      `/service-requests/me/workspace?${params.toString()}`,
    );
  }

  createServiceRequest(payload: CreateServiceRequestPayload): Observable<ServiceRequest> {
    return this.api.post<ServiceRequest>('/service-requests', payload);
  }

  openServiceRequest(id: string): Observable<ServiceRequest> {
    return this.api.patch<ServiceRequest>(`/service-requests/${id}/open`);
  }

  cancelServiceRequest(id: string): Observable<ServiceRequest> {
    return this.api.patch<ServiceRequest>(`/service-requests/${id}/cancel`);
  }

  listBids(auctionId?: string, page = 1): Observable<PageResult<Bid>> {
    const params = new URLSearchParams({ limit: '50', page: String(page) });

    if (auctionId) params.set('auctionId', auctionId);

    return this.api.get<PageResult<Bid>>(`/bids?${params.toString()}`);
  }

  listAllAuctionBids(auctionId: string): Observable<Bid[]> {
    return this.listBids(auctionId).pipe(
      expand((result) => {
        if (result.meta.page >= result.meta.totalPages) return EMPTY;
        if (result.meta.page >= 100)
          return throwError(() => new Error('Jumlah halaman penawaran melampaui batas pemuatan.'));
        return this.listBids(auctionId, result.meta.page + 1);
      }, 1),
      reduce((bids, result) => [...bids, ...result.items], [] as Bid[]),
    );
  }

  listMyBids(filters: SellerBidHistoryFilters = {}): Observable<SellerBidHistoryPage> {
    const params = new URLSearchParams({
      sort: filters.sort || 'NEWEST',
      page: String(filters.page || 1),
      limit: String(filters.limit || 20),
    });

    if (filters.auctionId) params.set('auctionId', filters.auctionId);
    if (filters.query) params.set('q', filters.query);
    if (filters.status && filters.status !== 'ALL') params.set('status', filters.status);

    return this.api.get<SellerBidHistoryPage>(`/bids/me?${params.toString()}`);
  }

  previewAllocation(
    auctionId: string,
    allocations: AllocationSelection[],
  ): Observable<AllocationPreview> {
    return this.api.post<AllocationPreview>(`/auctions/${auctionId}/allocation-preview`, {
      allocations,
    });
  }

  confirmAllocation(auctionId: string, allocations: AllocationSelection[]): Observable<OrderGroup> {
    return this.api.post<OrderGroup>(`/auctions/${auctionId}/allocations`, { allocations });
  }

  getOrderGroup(id: string): Observable<OrderGroup> {
    return this.api.get<OrderGroup>(`/order-groups/${id}`);
  }

  cancelOrderGroup(id: string, reason?: string): Observable<OrderGroup> {
    return this.api.patch<OrderGroup>(`/order-groups/${id}/cancel`, reason ? { reason } : {});
  }

  createBid(payload: CreateBidPayload): Observable<Bid> {
    return this.api.post<Bid>('/bids', payload);
  }

  withdrawBid(id: string): Observable<Bid> {
    return this.api.patch<Bid>(`/bids/${id}/withdraw`);
  }
}
