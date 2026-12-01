import { Order, Payment, PaymentTargetType, RentalOrder } from '../../core/models';
import { addMoney, rentalAmountDue } from '../../core/money';

export interface PaymentSettlementTarget {
  orderGroupId?: string | null;
  targetType: PaymentTargetType;
  targetId: string;
  kindLabel: string;
  subject: string;
  buyerLabel: string;
  amount: number;
  currency: string;
  createdAt: string;
  paymentExpiresAt?: string | null;
  existingPayment?: Payment;
}

export function settlementTargets(
  orders: Order[],
  rentals: RentalOrder[],
  payments: Payment[],
  shortIdentifier: (id: string) => string,
): PaymentSettlementTarget[] {
  const paymentsByTarget = new Map<string, Payment>();
  for (const payment of payments) {
    const targetId = payment.orderId || payment.rentalOrderId;
    if (targetId) paymentsByTarget.set(`${payment.targetType}:${targetId}`, payment);
  }

  return [
    ...orders.map((order) => ({
      targetType: 'AUCTION_ORDER' as const,
      targetId: order.id,
      orderGroupId: order.orderGroupId,
      kindLabel: 'Pesanan lelang',
      subject: order.auction?.title || order.serviceRequest?.title || order.asset?.name || order.id,
      buyerLabel: order.buyer?.name || order.buyer?.email || shortIdentifier(order.buyerId),
      amount: addMoney(order.amount, order.depositAmount ?? 0),
      currency: order.currency,
      createdAt: order.createdAt,
      paymentExpiresAt: order.paymentExpiresAt,
      existingPayment: paymentsByTarget.get(`AUCTION_ORDER:${order.id}`),
    })),
    ...rentals.map((rental) => ({
      targetType: 'RENTAL_ORDER' as const,
      targetId: rental.id,
      kindLabel: 'Sewa langsung',
      subject: rental.asset?.name || rental.notes || rental.id,
      buyerLabel: rental.buyer?.name || rental.buyer?.email || shortIdentifier(rental.buyerId),
      amount: rentalAmountDue(rental),
      currency: rental.currency,
      createdAt: rental.createdAt,
      paymentExpiresAt: rental.paymentExpiresAt,
      existingPayment: paymentsByTarget.get(`RENTAL_ORDER:${rental.id}`),
    })),
  ].sort((left, right) => {
    const leftDeadline = left.paymentExpiresAt || left.createdAt;
    const rightDeadline = right.paymentExpiresAt || right.createdAt;
    return new Date(leftDeadline).getTime() - new Date(rightDeadline).getTime();
  });
}
