import {
  AdminDashboardSummary,
  Order,
  OrderStatus,
  PageResult,
  RentalOrder,
} from '../../core/models';

export const ADMIN_MARKET_PAGE_LIMIT = 10;

export function marketStatusCount(
  summary: AdminDashboardSummary | null,
  orders: readonly Order[],
  rentals: readonly RentalOrder[],
  status: OrderStatus,
): number {
  if (!summary) {
    return (
      orders.filter((order) => order.status === status).length +
      rentals.filter((rental) => rental.status === status).length
    );
  }
  return (
    (summary.orders.auctionOrdersByStatus[status] ?? 0) +
    (summary.orders.rentalOrdersByStatus[status] ?? 0)
  );
}

export function marketAllCount(
  summary: AdminDashboardSummary | null,
  orderTotal: number,
  rentalTotal: number,
): number {
  if (!summary) return orderTotal + rentalTotal;
  return (
    Object.values(summary.orders.auctionOrdersByStatus).reduce(
      (total, count) => total + (count ?? 0),
      0,
    ) +
    Object.values(summary.orders.rentalOrdersByStatus).reduce(
      (total, count) => total + (count ?? 0),
      0,
    )
  );
}

export function pendingFulfillmentCount(
  summary: AdminDashboardSummary | null,
  orders: readonly Order[],
  rentals: readonly RentalOrder[],
): number {
  return (
    marketStatusCount(summary, orders, rentals, 'PENDING_PAYMENT') +
    marketStatusCount(summary, orders, rentals, 'CONFIRMED')
  );
}

export function marketPageStart(meta: PageResult<unknown>['meta']): number {
  return meta.total === 0 ? 0 : (meta.page - 1) * meta.limit + 1;
}

export function marketPageEnd(meta: PageResult<unknown>['meta']): number {
  return Math.min(meta.page * meta.limit, meta.total);
}

function paginate<T>(items: readonly T[], requestedPage: number): PageResult<T> {
  const totalPages = Math.ceil(items.length / ADMIN_MARKET_PAGE_LIMIT);
  const page = Math.min(requestedPage, Math.max(totalPages, 1));
  const start = (page - 1) * ADMIN_MARKET_PAGE_LIMIT;
  return {
    items: items.slice(start, start + ADMIN_MARKET_PAGE_LIMIT),
    meta: { page, limit: ADMIN_MARKET_PAGE_LIMIT, total: items.length, totalPages },
  };
}

function matchesSearch(values: (string | null | undefined)[], search: string): boolean {
  return values.filter(Boolean).join(' ').toLocaleLowerCase('id-ID').includes(search);
}

export function demoMarketPages(
  orders: readonly Order[],
  rentals: readonly RentalOrder[],
  filters: { search: string; status: OrderStatus | ''; orderPage: number; rentalPage: number },
): { orders: PageResult<Order>; rentals: PageResult<RentalOrder> } {
  const search = filters.search.toLocaleLowerCase('id-ID');
  const filteredOrders = orders.filter((order) => {
    if (filters.status && order.status !== filters.status) return false;
    if (!search) return true;
    return matchesSearch(
      [
        order.id,
        order.auction?.title,
        order.serviceRequest?.title,
        order.asset?.name,
        order.buyer?.name,
        order.buyer?.email,
        order.vendor?.name,
        order.vendor?.email,
        order.notes,
      ],
      search,
    );
  });
  const filteredRentals = rentals.filter((rental) => {
    if (filters.status && rental.status !== filters.status) return false;
    if (!search) return true;
    return matchesSearch(
      [
        rental.id,
        rental.asset?.name,
        rental.buyer?.name,
        rental.buyer?.email,
        rental.vendor?.name,
        rental.vendor?.email,
        rental.notes,
      ],
      search,
    );
  });
  return {
    orders: paginate(filteredOrders, filters.orderPage),
    rentals: paginate(filteredRentals, filters.rentalPage),
  };
}
