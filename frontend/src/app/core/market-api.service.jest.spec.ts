import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of, throwError } from 'rxjs';

import { ApiClientService } from './api-client.service';
import {
  CreateBidPayload,
  CreateServiceRequestPayload,
  MarketApiService,
} from './market-api.service';

describe('MarketApiService', () => {
  let service: MarketApiService;
  let api: { [K in 'get' | 'post' | 'patch']: jest.Mock<ApiClientService[K]> };

  beforeEach(() => {
    api = {
      get: jest.fn<ApiClientService['get']>(),
      post: jest.fn<ApiClientService['post']>(),
      patch: jest.fn<ApiClientService['patch']>(),
    };
    TestBed.configureTestingModule({
      providers: [MarketApiService, { provide: ApiClientService, useValue: api }],
    });
    service = TestBed.inject(MarketApiService);
  });

  it('requests only open reverse auctions for the seller workspace', () => {
    service.listAuctions({ auctionType: 'REVERSE', status: 'OPEN' });

    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/auctions?limit=50&auctionType=REVERSE&status=OPEN');
  });

  it('loads every bid page instead of silently truncating buyer comparison', async () => {
    api.get
      .mockReturnValueOnce(of({ items: [{ id: 'first' }], meta: { page: 1, totalPages: 2 } }))
      .mockReturnValueOnce(of({ items: [{ id: 'second' }], meta: { page: 2, totalPages: 2 } }));
    const result = await firstValueFrom(service.listAllAuctionBids('auction-1'));
    expect(result.map((bid) => bid.id)).toEqual(['first', 'second']);
    expect(api.get).toHaveBeenLastCalledWith('/bids?limit=50&page=2&auctionId=auction-1');
  });

  it('does not disguise a failed bid page as an empty comparison', async () => {
    api.get.mockReturnValueOnce(throwError(() => new Error('Connection lost')));
    await expect(firstValueFrom(service.listAllAuctionBids('auction-1'))).rejects.toThrow(
      'Connection lost',
    );
  });

  it('preserves the proposed seller listing in a reverse-auction bid', () => {
    const payload: CreateBidPayload = {
      auctionId: 'auction-1',
      assetId: 'asset-1',
      amount: 425000,
      currency: 'IDR',
      notes: 'Termasuk pengambilan dan pengantaran.',
    };

    service.createBid(payload);

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/bids', payload);
  });

  it('requests only reverse auctions created by the current buyer', () => {
    service.listMyAuctions({ auctionType: 'REVERSE' });

    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/auctions/me?limit=50&auctionType=REVERSE');
  });

  it('serializes seller opportunity matching, sorting, and pagination', () => {
    service.listSellerOpportunities({
      query: 'dokumen jakarta',
      filter: 'MATCHED',
      categoryId: 'c0000000-0000-4000-8000-000000000001',
      sort: 'BUDGET_DESC',
      page: 2,
      limit: 6,
    });

    const requestedUrl = api.get.mock.calls.at(-1)![0];
    const url = new URL(requestedUrl, 'http://localhost');
    expect(url.pathname).toBe('/auctions/opportunities');
    expect(Object.fromEntries(url.searchParams.entries())).toEqual({
      filter: 'MATCHED',
      sort: 'BUDGET_DESC',
      page: '2',
      limit: '6',
      q: 'dokumen jakarta',
      categoryId: 'c0000000-0000-4000-8000-000000000001',
    });
  });

  it('serializes seller bid history search, status, sorting, and pagination', () => {
    service.listMyBids({
      query: 'regional',
      status: 'ACTIVE',
      sort: 'AMOUNT_DESC',
      page: 2,
      limit: 5,
    });

    const requestedUrl = api.get.mock.calls.at(-1)![0];
    const url = new URL(requestedUrl, 'http://localhost');
    expect(url.pathname).toBe('/bids/me');
    expect(Object.fromEntries(url.searchParams.entries())).toEqual({
      sort: 'AMOUNT_DESC',
      page: '2',
      limit: '5',
      q: 'regional',
      status: 'ACTIVE',
    });
  });

  it('serializes buyer request workspace filters and pagination', () => {
    service.listMyRequestWorkspace({
      query: 'venue jakarta',
      statusGroup: 'SELECTED',
      categoryId: 'c0000000-0000-4000-8000-000000000001',
      sort: 'BUDGET_DESC',
      page: 2,
      limit: 6,
    });

    const requestedUrl = api.get.mock.calls.at(-1)![0];
    const url = new URL(requestedUrl, 'http://localhost');
    expect(url.pathname).toBe('/service-requests/me/workspace');
    expect(Object.fromEntries(url.searchParams.entries())).toEqual({
      statusGroup: 'SELECTED',
      sort: 'BUDGET_DESC',
      page: '2',
      limit: '6',
      q: 'venue jakarta',
      categoryId: 'c0000000-0000-4000-8000-000000000001',
    });
  });

  it('loads one auction room by id', () => {
    service.getAuction('auction-1');

    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/auctions/auction-1');
  });

  it('loads one buyer service request by id', () => {
    service.getServiceRequest('request-1');

    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/service-requests/request-1');
  });

  it('preserves category attributes when a buyer creates a service request', () => {
    const payload: CreateServiceRequestPayload = {
      categoryId: 'c0000000-0000-4000-8000-000000000001',
      requestType: 'OTHER',
      title: 'Kebutuhan ruang rapat regional',
      startAt: '2030-07-10T02:00:00.000Z',
      endAt: '2030-07-10T10:00:00.000Z',
      maxBudget: 5000000,
      currency: 'IDR',
      status: 'DRAFT',
      requestedAttributeValues: [
        {
          categoryAttributeId: 'd0000000-0000-4000-8000-000000000001',
          value: 80,
        },
      ],
    };

    service.createServiceRequest(payload);

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/service-requests', payload);
  });

  it('selects a reverse-auction winner through the auction action endpoint', () => {
    service.selectAuctionWinner('auction-1', 'bid-1');

    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(api.patch).toHaveBeenCalledWith('/auctions/auction-1/select-winner', {
      bidId: 'bid-1',
    });
  });
});
