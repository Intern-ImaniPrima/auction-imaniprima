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
