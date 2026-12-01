import { describe, expect, it } from '@jest/globals';
import { AdminDashboardSummary, Order, PageResult, RentalOrder } from '../../core/models';
import {
  marketAllCount,
  marketPageEnd,
  marketPageStart,
  marketStatusCount,
  pendingFulfillmentCount,
} from './admin-market-read-model';

function order(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-1',
    orderType: 'REVERSE_AUCTION',
    auctionId: 'auction-1',
    winningBidId: 'bid-1',
    buyerId: 'buyer-1',
    vendorId: 'seller-1',
    amount: 100000,
    currency: 'IDR',
    status: 'PENDING_PAYMENT',
    createdAt: '2026-10-12T00:00:00Z',
    ...overrides,
  };
}
function rental(overrides: Partial<RentalOrder> = {}): RentalOrder {
  return {
    id: 'rental-1',
    buyerId: 'buyer-1',
    vendorId: 'seller-1',
    assetId: 'asset-1',
    availabilityId: 'availability-1',
    priceAmount: 100000,
    currency: 'IDR',
    status: 'CONFIRMED',
    createdAt: '2026-10-12T00:00:00Z',
    ...overrides,
  };
}

describe('Admin Market read model', () => {
  const summary: AdminDashboardSummary = {
    orders: {
      auctionOrdersByStatus: { PENDING_PAYMENT: 25, CANCELLED: 2 },
      rentalOrdersByStatus: { CONFIRMED: 16, COMPLETED: 8 },
    },
  };

  it('uses global summary rather than page data or pagination totals', () => {
    expect(marketAllCount(summary, 999, 999)).toBe(51);
    expect(marketStatusCount(summary, [order()], [rental()], 'PENDING_PAYMENT')).toBe(25);
    expect(marketStatusCount(summary, [], [], 'CONFIRMED')).toBe(16);
    expect(pendingFulfillmentCount(summary, [], [])).toBe(41);
  });
  it('treats absent summary statuses as zero without falling back to visible rows', () => {
    const empty: AdminDashboardSummary = {
      orders: { auctionOrdersByStatus: {}, rentalOrdersByStatus: {} },
    };
    expect(marketStatusCount(empty, [order()], [rental()], 'PENDING_PAYMENT')).toBe(0);
    expect(marketAllCount(empty, 99, 99)).toBe(0);
  });
  it('keeps the distinct fallbacks for total counts and visible status rows', () => {
    const orders = [order(), order({ id: 'cancelled', status: 'CANCELLED' })];
    const rentals = [rental(), rental({ id: 'complete', status: 'COMPLETED' })];
    expect(marketAllCount(null, 21, 9)).toBe(30);
    expect(marketStatusCount(null, orders, rentals, 'PENDING_PAYMENT')).toBe(1);
    expect(marketStatusCount(null, orders, rentals, 'CONFIRMED')).toBe(1);
    expect(pendingFulfillmentCount(null, orders, rentals)).toBe(2);
  });
  it('starts and ends an empty page at zero', () => {
    const meta: PageResult<Order>['meta'] = { page: 1, limit: 10, total: 0, totalPages: 0 };
    expect(marketPageStart(meta)).toBe(0);
    expect(marketPageEnd(meta)).toBe(0);
  });
  it('calculates row ranges for a partially populated final page', () => {
    const meta: PageResult<Order>['meta'] = { page: 3, limit: 10, total: 24, totalPages: 3 };
    expect(marketPageStart(meta)).toBe(21);
    expect(marketPageEnd(meta)).toBe(24);
  });
});
