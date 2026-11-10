import { describe, expect, it } from '@jest/globals';
import { Order, OrderSpecificationSnapshot } from './models';
import { originalOrderAmount } from './original-order-amount';

const bid = {
  id: 'bid',
  bidderId: 'seller',
  amount: 100000,
  currency: 'IDR',
  status: 'WINNING' as const,
  submittedAt: '2026-11-02T00:00:00Z',
};
const order: Order = {
  id: 'order',
  orderType: 'REVERSE_AUCTION',
  auctionId: 'auction',
  winningBidId: bid.id,
  buyerId: 'buyer',
  vendorId: 'seller',
  amount: 120000,
  currency: 'IDR',
  status: 'CONFIRMED',
  createdAt: '2026-11-02T00:00:00Z',
  winningBid: bid,
};
const snapshot: OrderSpecificationSnapshot = {
  version: 1,
  capturedAt: order.createdAt,
  availability: {
    id: 'slot',
    assetId: 'asset',
    quantity: 2,
    startAt: order.createdAt,
    endAt: '2026-11-02T01:00:00Z',
    currency: 'IDR',
  },
  offer: {
    version: 1,
    listingName: 'Unit setara',
    quantity: 4,
    attributes: [],
    priceBasis: 'PER_UNIT',
    unitOfferAmount: 25000,
    offeredTotalAmount: 100000,
  },
};

describe('originalOrderAmount', () => {
  it('uses the frozen winning bid, not the amended amount, deposit or catalogue rate', () => {
    expect(originalOrderAmount({ ...order, depositAmount: 10000, unitPriceAmount: 800000 })).toBe(
      100000,
    );
    expect(originalOrderAmount({ ...order, amount: 999000, quantity: 3 })).toBe(100000);
  });

  it('uses only the reserved share of a per-unit bid, not the entire offered quantity', () => {
    expect(
      originalOrderAmount({ ...order, orderGroupId: 'group', specificationSnapshot: snapshot }),
    ).toBe(50000);
  });

  it('keeps currency precision when multiplying an allocated per-unit quote', () => {
    expect(
      originalOrderAmount({
        ...order,
        orderGroupId: 'group',
        specificationSnapshot: {
          ...snapshot,
          offer: { ...snapshot.offer!, unitOfferAmount: 0.29 },
          availability: { ...snapshot.availability!, quantity: 3 },
        },
      }),
    ).toBe(0.87);
  });

  it('takes a fixed package once and never silently splits it', () => {
    const fixed = {
      ...snapshot,
      offer: { ...snapshot.offer!, priceBasis: 'FIXED_PACKAGE' as const },
    };
    expect(
      originalOrderAmount({ ...order, orderGroupId: 'group', specificationSnapshot: fixed }),
    ).toBeNull();
    expect(
      originalOrderAmount({
        ...order,
        orderGroupId: 'group',
        specificationSnapshot: {
          ...fixed,
          availability: { ...fixed.availability!, quantity: 4 },
        },
      }),
    ).toBe(100000);
  });

  it('does not guess a historical price from a mutable amount when frozen evidence is missing', () => {
    expect(originalOrderAmount(null)).toBeNull();
    expect(originalOrderAmount({ ...order, winningBid: null })).toBeNull();
    expect(originalOrderAmount({ ...order, orderGroupId: 'group' })).toBeNull();
    expect(originalOrderAmount({ ...order, winningBid: { ...bid, amount: NaN } })).toBeNull();
  });

  it.each([0, -1, 1.5, 5, Infinity])(
    'rejects an invalid frozen allocation quantity %s',
    (quantity) => {
      expect(
        originalOrderAmount({
          ...order,
          orderGroupId: 'group',
          specificationSnapshot: {
            ...snapshot,
            availability: { ...snapshot.availability!, quantity },
          },
        }),
      ).toBeNull();
    },
  );

  it.each([undefined, -1, Infinity, 1.001, 999999999999.99])(
    'rejects missing, unsafe or invalid unit quote %s',
    (unitOfferAmount) => {
      expect(
        originalOrderAmount({
          ...order,
          orderGroupId: 'group',
          specificationSnapshot: {
            ...snapshot,
            offer: { ...snapshot.offer!, unitOfferAmount },
          },
        }),
      ).toBeNull();
    },
  );
});
