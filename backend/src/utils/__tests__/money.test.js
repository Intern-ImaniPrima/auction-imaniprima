const { isMoney, positiveMoneySchema, nonnegativeMoneySchema } = require('../money');

describe('database-compatible monetary validation', () => {
  it.each([0.01, 0.1, 0.29, 10.01, 800000.5, 999999999999.99])(
    'preserves valid amount %s without rounding',
    (value) => {
      expect(isMoney(value)).toBe(true);
      expect(positiveMoneySchema.parse(String(value))).toBe(value);
    }
  );
  it.each([-1, 0.001, 10.001, NaN, Infinity, 1000000000000])(
    'rejects invalid amount %s before persistence',
    (value) => {
      expect(isMoney(value)).toBe(false);
      expect(positiveMoneySchema.safeParse(value).success).toBe(false);
      expect(nonnegativeMoneySchema.safeParse(value).success).toBe(false);
    }
  );
  it('allows zero for blocked/draft supply but not a payable price', () => {
    expect(nonnegativeMoneySchema.parse(0)).toBe(0);
    expect(positiveMoneySchema.safeParse(0).success).toBe(false);
  });
});
