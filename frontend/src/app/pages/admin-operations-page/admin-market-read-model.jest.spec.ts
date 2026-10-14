import { describe, expect, it } from '@jest/globals';
import { AdminDashboardSummary, Order, PageResult, RentalOrder } from '../../core/models';
import {
  demoMarketPages,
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
const filters = { search: '', status: '' as const, orderPage: 1, rentalPage: 1 };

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
  it('keeps zero-result pagination on page one with zero total pages', () => {
    const result = demoMarketPages([], [], { ...filters, orderPage: 9, rentalPage: 9 });
    expect(result.orders).toEqual({
      items: [],
      meta: { page: 1, limit: 10, total: 0, totalPages: 0 },
    });
    expect(result.rentals).toEqual({ items: [], meta: result.orders.meta });
    expect(marketPageStart(result.orders.meta)).toBe(0);
    expect(marketPageEnd(result.orders.meta)).toBe(0);
  });
  it('paginates each source independently and preserves the input order without mutation', () => {
    const orders = Object.freeze(
      Array.from({ length: 21 }, (_, index) => order({ id: `order-${index}` })),
    );
    const rentals = Object.freeze([rental()]);
    const result = demoMarketPages(orders, rentals, { ...filters, orderPage: 8, rentalPage: 2 });
    expect(result.orders.items.map((item) => item.id)).toEqual(['order-20']);
    expect(result.orders.meta).toEqual({ page: 3, limit: 10, total: 21, totalPages: 3 });
    expect(result.rentals.meta.page).toBe(1);
    expect(orders).toHaveLength(21);
    expect(orders[0].id).toBe('order-0');
    expect(result.rentals.items).not.toBe(rentals);
  });
  it('combines status filtering and case-insensitive multi-field search before pagination', () => {
    const orders = [
      order({ notes: 'Gudang Timur' }),
      order({ id: 'wrong-status', notes: 'Gudang Timur', status: 'CANCELLED' }),
      order({ id: 'different', notes: 'Lokasi Barat' }),
    ];
    const result = demoMarketPages(
      orders,
      [rental({ status: 'PENDING_PAYMENT', notes: 'gudang timur' })],
      { ...filters, search: 'GUDANG TIMUR', status: 'PENDING_PAYMENT' },
    );
    expect(result.orders.items.map((item) => item.id)).toEqual(['order-1']);
    expect(result.rentals.items.map((item) => item.id)).toEqual(['rental-1']);
  });
  it('searches optional actor fields without requiring loaded relations', () => {
    const buyer = {
      id: 'buyer-1',
      name: 'Buyer Timur',
      email: 'buyer.timur@example.test',
      verificationStatus: 'VERIFIED' as const,
    };
    const vendor = {
      id: 'seller-1',
      name: 'Seller Barat',
      email: 'seller.barat@example.test',
      verificationStatus: 'VERIFIED' as const,
    };
    const orders = [order({ buyer, vendor })];
    const rentals = [rental({ buyer, vendor })];
    for (const search of ['BUYER.TIMUR@EXAMPLE.TEST', 'SELLER BARAT']) {
      const result = demoMarketPages(orders, rentals, { ...filters, search });
      expect(result.orders.items).toHaveLength(1);
      expect(result.rentals.items).toHaveLength(1);
    }
    expect(
      demoMarketPages([order()], [rental()], { ...filters, search: 'missing' }).orders.items,
    ).toEqual([]);
  });
  it('calculates row ranges for a partially populated final page', () => {
    const meta: PageResult<Order>['meta'] = { page: 3, limit: 10, total: 24, totalPages: 3 };
    expect(marketPageStart(meta)).toBe(21);
    expect(marketPageEnd(meta)).toBe(24);
  });
});
