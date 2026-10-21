const { randomUUID } = require('node:crypto');
const {
  resolveBidQuote,
  resolveReverseQuantity,
  serializeQuote,
  MULTI,
  PER_UNIT
} = require('../reverse-quote');
const { allocationPlan, allocationPreviewSchema } = require('../../auctions/reverse-allocation');
const { createBidSchema } = require('../bid.validation');

const startAt = new Date('2099-10-21T02:00Z');
const endAt = new Date('2099-10-21T10:00Z');
const at = (hours) => new Date(+startAt + hours * 3600000);
const period = (from, to, quantity) => ({
  startAt: at(from).toISOString(),
  endAt: at(to).toISOString(),
  quantity
});
const auction = () => ({
  id: randomUUID(),
  auctionType: 'REVERSE',
  startingPrice: 8000000,
  serviceRequest: { fulfillmentMode: MULTI, quantity: 6, maxQuantity: 7, startAt, endAt }
});
const bid = (a, quantity, amount, extra = {}) => ({
  id: randomUUID(),
  auctionId: a.id,
  status: 'ACTIVE',
  quantity,
  amount,
  ...extra
});

describe('explicit fixed-package and full-interval unit quotes', () => {
  it('preserves legacy fixed totals and allows partial quantities only in opt-in multi mode', () => {
    const a = auction();
    expect(resolveBidQuote({ amount: 1500000 }, a, 2)).toEqual({
      priceBasis: 'FIXED_PACKAGE',
      amount: 1500000
    });
    expect(resolveReverseQuantity({ quantity: 2 }, a, { startAt, endAt })).toEqual({
      quantity: 2,
      quantityPeriods: null
    });
    a.serviceRequest.fulfillmentMode = 'SINGLE_SELLER';
    expect(() => resolveReverseQuantity({ quantity: 2 }, a, { startAt, endAt })).toThrow();
    expect(serializeQuote({ amount: 1500000 })).toEqual({});
  });
  it('computes a full reference total while keeping the one-unit entire-interval amount explicit', () => {
    expect(resolveBidQuote({ priceBasis: PER_UNIT, unitOfferAmount: '10.01' }, auction(), 3)).toEqual({
      priceBasis: PER_UNIT,
      unitOfferAmount: 10.01,
      amount: 30.03
    });
    expect(serializeQuote({ priceBasis: PER_UNIT, unitOfferAmount: '10.01' })).toEqual({
      priceBasis: PER_UNIT,
      unitOfferAmount: 10.01
    });
  });
  it.each([
    { priceBasis: PER_UNIT, amount: 30, unitOfferAmount: 10 },
    { priceBasis: PER_UNIT },
    { amount: 30, unitOfferAmount: 10 },
    {},
    { priceBasis: 'AUTOMATIC', amount: 30 },
    { priceBasis: PER_UNIT, unitOfferAmount: '10.001' },
    { priceBasis: PER_UNIT, unitOfferAmount: 999999999999.99 }
  ])('rejects ambiguous, missing, unsupported or overflowing price input %j', (value) => {
    expect(() => resolveBidQuote(value, auction(), 3)).toThrow();
  });
  it('rejects unit quotes for forward, single-winner and phased flows', () => {
    const a = auction();
    for (const variant of [
      { ...a, auctionType: 'FORWARD' },
      { ...a, serviceRequest: { ...a.serviceRequest, fulfillmentMode: 'SINGLE_SELLER' } },
      { ...a, serviceRequest: { ...a.serviceRequest, quantityPeriods: [period(0, 8, 6)] } }
    ])
      expect(() => resolveBidQuote({ priceBasis: PER_UNIT, unitOfferAmount: 10 }, variant, 3)).toThrow();
  });
  it('validates exclusive money fields through the actual HTTP bid schema', () => {
    const base = { auctionId: randomUUID(), assetId: randomUUID(), quantity: 3 };
    expect(createBidSchema.safeParse({ ...base, priceBasis: PER_UNIT, unitOfferAmount: 10 }).success).toBe(
      true
    );
    expect(createBidSchema.safeParse({ ...base, amount: 30 }).success).toBe(true);
    expect(
      createBidSchema.safeParse({ ...base, priceBasis: PER_UNIT, amount: 30, unitOfferAmount: 10 }).success
    ).toBe(false);
    expect(createBidSchema.safeParse(base).success).toBe(false);
    expect(createBidSchema.safeParse({ ...base, priceBasis: PER_UNIT, unitOfferAmount: true }).success).toBe(
      false
    );
  });
  it('validates partial phased quantities without inventing new boundaries or accepting excessive demand', () => {
    const a = auction();
    a.serviceRequest = {
      ...a.serviceRequest,
      quantity: 4,
      maxQuantity: null,
      quantityPeriods: [period(0, 2, 2), period(2, 6, 4), period(6, 8, 2)]
    };
    expect(
      resolveReverseQuantity(
        { quantity: 2, quantityPeriods: [period(0, 2, 1), period(2, 6, 2), period(6, 8, 1)] },
        a,
        { startAt, endAt }
      ).quantity
    ).toBe(2);
    expect(() =>
      resolveReverseQuantity({ quantity: 2, quantityPeriods: [period(0, 3, 1), period(3, 8, 2)] }, a, {
        startAt,
        endAt
      })
    ).toThrow();
    expect(() => resolveReverseQuantity({ quantity: 3 }, a, { startAt, endAt })).toThrow();
  });
});

describe('buyer-composed allocation preview math', () => {
  it('combines selected unit quantities and whole packages without multiplying by hours', () => {
    const a = auction();
    const unit = bid(a, 4, 4000000, { priceBasis: PER_UNIT, unitOfferAmount: 1000000 });
    const fixed = bid(a, 2, 1500000);
    const plan = allocationPlan(a, [{ bidId: unit.id, quantity: 4 }, { bidId: fixed.id }], [unit, fixed]);
    expect(plan.totalAmount.toNumber()).toBe(5500000);
    expect(plan).toMatchObject({
      complete: true,
      withinBudget: true,
      issues: [],
      coverage: [{ allocatedQuantity: 6 }]
    });
    expect(
      allocationPlan(a, [{ bidId: unit.id, quantity: 3 }, { bidId: fixed.id }], [unit, fixed]).issues
    ).toMatchObject([{ code: 'QUANTITY_SHORTAGE', missingQuantity: 1 }]);
    expect(() => allocationPlan(a, [{ bidId: fixed.id, quantity: 1 }], [fixed])).toThrow('Paket tetap');
  });
  it('allows exactly the maximum, identifies excess and never chooses suppliers automatically', () => {
    const a = auction();
    const unit = bid(a, 7, 70, { priceBasis: PER_UNIT, unitOfferAmount: 10 });
    const extra = bid(a, 1, 10);
    expect(allocationPlan(a, [{ bidId: unit.id }], [unit]).issues).toEqual([]);
    const tooMany = allocationPlan(a, [{ bidId: unit.id }, { bidId: extra.id }], [unit, extra]);
    expect(tooMany.issues).toMatchObject([{ code: 'QUANTITY_EXCESS', excessQuantity: 1 }]);
    expect(tooMany.entries).toHaveLength(2);
  });
  it('returns budget issues for a chosen combination and uses exact minor-unit arithmetic', () => {
    const a = auction();
    a.serviceRequest = { ...a.serviceRequest, quantity: 2, maxQuantity: 2, maxBudget: 0.29 };
    const one = bid(a, 1, 0.1);
    const two = bid(a, 1, 0.2);
    const result = allocationPlan(a, [{ bidId: one.id }, { bidId: two.id }], [one, two]);
    expect(result.totalAmount.toString()).toBe('0.3');
    expect(result).toMatchObject({
      complete: true,
      withinBudget: false,
      issues: [{ code: 'BUDGET_EXCEEDED', excessAmount: 0.01 }]
    });
  });
  it('checks coverage of every phased period rather than comparing summary peaks', () => {
    const a = auction();
    a.serviceRequest = {
      ...a.serviceRequest,
      quantity: 4,
      maxQuantity: null,
      quantityPeriods: [period(0, 2, 2), period(2, 6, 4), period(6, 8, 2)]
    };
    const one = bid(a, 2, 100, { quantityPeriods: [period(0, 2, 1), period(2, 6, 2), period(6, 8, 1)] });
    const two = bid(a, 1, 100, { quantityPeriods: [period(0, 8, 1)] });
    expect(allocationPlan(a, [{ bidId: one.id }, { bidId: two.id }], [one, two]).issues).toMatchObject([
      { code: 'QUANTITY_SHORTAGE', missingQuantity: 1, startAt: at(2), endAt: at(6) }
    ]);
    expect(() => allocationPlan(a, [{ bidId: one.id }, { bidId: bid(a, 2, 100).id }], [one])).toThrow(
      'tidak ditemukan'
    );
  });
  it('rejects duplicate IDs, excess allocation, inactive/foreign bids and mixed schedules', () => {
    const a = auction();
    const one = bid(a, 3, 100);
    const two = bid(a, 3, 100, { offeredStartAt: at(1), offeredEndAt: at(9) });
    const run = (selections, rows = [one]) => allocationPlan(a, selections, rows);
    expect(() => run([{ bidId: one.id }, { bidId: one.id }])).toThrow();
    expect(() => run([{ bidId: one.id, quantity: 4 }])).toThrow();
    expect(() => run([{ bidId: one.id }], [{ ...one, status: 'WITHDRAWN' }])).toThrow();
    expect(() => run([{ bidId: one.id }], [{ ...one, auctionId: randomUUID() }])).toThrow();
    expect(() => run([{ bidId: one.id }, { bidId: two.id }], [one, two])).toThrow('jadwal');
    expect(allocationPreviewSchema.safeParse({ allocations: [{ bidId: one.id }], amount: 1 }).success).toBe(
      false
    );
  });
});
