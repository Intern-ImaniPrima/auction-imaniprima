import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import {
  AssetType,
  Auction,
  AuctionStatus,
  AuctionType,
  Bid,
  Category,
  PageResult,
  ServiceRequest,
  ServiceRequestStatus,
} from './models';
import { ApiClientService } from './api-client.service';

export interface CreateServiceRequestPayload {
  categoryId?: string;
  requestType: AssetType;
  title: string;
  description?: string | null;
  originLocation?: string | null;
  destinationLocation?: string | null;
  startAt: string;
  endAt: string;
  maxBudget?: number | null;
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
  amount: number;
  currency: string;
  notes?: string | null;
}

@Injectable({
  providedIn: 'root',
})
export class MarketApiService {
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

  getAuction(id: string): Observable<Auction> {
    return this.api.get<Auction>(`/auctions/${id}`);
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

  listCategories(): Observable<PageResult<Category>> {
    return this.api.get<PageResult<Category>>('/categories?includeAttributes=true&limit=100');
  }

  listServiceRequests(): Observable<PageResult<ServiceRequest>> {
    return this.api.get<PageResult<ServiceRequest>>('/service-requests?limit=50');
  }

  listMyServiceRequests(): Observable<PageResult<ServiceRequest>> {
    return this.api.get<PageResult<ServiceRequest>>('/service-requests/me?limit=50');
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

  listBids(auctionId?: string): Observable<PageResult<Bid>> {
    const params = new URLSearchParams({ limit: '50' });

    if (auctionId) params.set('auctionId', auctionId);

    return this.api.get<PageResult<Bid>>(`/bids?${params.toString()}`);
  }

  listMyBids(): Observable<PageResult<Bid>> {
    return this.api.get<PageResult<Bid>>('/bids/me?limit=50');
  }

  createBid(payload: CreateBidPayload): Observable<Bid> {
    return this.api.post<Bid>('/bids', payload);
  }

  withdrawBid(id: string): Observable<Bid> {
    return this.api.patch<Bid>(`/bids/${id}/withdraw`);
  }
}
