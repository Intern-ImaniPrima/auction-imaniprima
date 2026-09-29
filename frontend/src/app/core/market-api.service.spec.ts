import { TestBed } from '@angular/core/testing';

import { ApiClientService } from './api-client.service';
import {
  CreateBidPayload,
  CreateServiceRequestPayload,
  MarketApiService,
} from './market-api.service';

describe('MarketApiService', () => {
  let service: MarketApiService;
  let api: jasmine.SpyObj<ApiClientService>;

  beforeEach(() => {
    api = jasmine.createSpyObj<ApiClientService>('ApiClientService', ['get', 'post', 'patch']);
    TestBed.configureTestingModule({
      providers: [MarketApiService, { provide: ApiClientService, useValue: api }],
    });
    service = TestBed.inject(MarketApiService);
  });

  it('requests only open reverse auctions for the seller workspace', () => {
    service.listAuctions({ auctionType: 'REVERSE', status: 'OPEN' });

    expect(api.get).toHaveBeenCalledOnceWith('/auctions?limit=50&auctionType=REVERSE&status=OPEN');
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

    expect(api.post).toHaveBeenCalledOnceWith('/bids', payload);
  });

  it('requests only reverse auctions created by the current buyer', () => {
    service.listMyAuctions({ auctionType: 'REVERSE' });

    expect(api.get).toHaveBeenCalledOnceWith('/auctions/me?limit=50&auctionType=REVERSE');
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

    const requestedUrl = api.get.calls.mostRecent().args[0];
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

    const requestedUrl = api.get.calls.mostRecent().args[0];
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

    const requestedUrl = api.get.calls.mostRecent().args[0];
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

    expect(api.get).toHaveBeenCalledOnceWith('/auctions/auction-1');
  });

  it('loads one buyer service request by id', () => {
    service.getServiceRequest('request-1');

    expect(api.get).toHaveBeenCalledOnceWith('/service-requests/request-1');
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

    expect(api.post).toHaveBeenCalledOnceWith('/service-requests', payload);
  });

  it('selects a reverse-auction winner through the auction action endpoint', () => {
    service.selectAuctionWinner('auction-1', 'bid-1');

    expect(api.patch).toHaveBeenCalledOnceWith('/auctions/auction-1/select-winner', {
      bidId: 'bid-1',
    });
  });
});
