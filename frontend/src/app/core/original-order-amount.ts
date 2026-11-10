import { Order } from './models';
import { MAX_MONEY_MINOR, moneyMinorUnits } from './money';

// Awarded bids remain frozen when an order is amended. Never pair the original schedule
// with the mutable order amount, or charge a partial allocation for the Seller's whole bid.
export function originalOrderAmount(order: Order | null): number | null {
  if (!order) return null;
  const offer = order.specificationSnapshot?.offer;
  if (order.orderGroupId) {
    const quantity = order.specificationSnapshot?.availability?.quantity;
    if (
      !quantity ||
      quantity < 1 ||
      !Number.isSafeInteger(quantity) ||
      !offer?.quantity ||
      !Number.isSafeInteger(offer.quantity) ||
      quantity > offer.quantity
    )
      return null;
    if (offer.priceBasis === 'PER_UNIT') {
      const unitMinor =
        offer.unitOfferAmount == null ? null : moneyMinorUnits(offer.unitOfferAmount);
      if (unitMinor === null) return null;
      const totalMinor = unitMinor * quantity;
      return Number.isSafeInteger(totalMinor) && totalMinor <= MAX_MONEY_MINOR
        ? totalMinor / 100
        : null;
    }
    if (offer.priceBasis !== 'FIXED_PACKAGE' || quantity !== offer.quantity) return null;
  }
  const amount = order.winningBid?.amount;
  return amount != null && moneyMinorUnits(amount) !== null ? amount : null;
}
