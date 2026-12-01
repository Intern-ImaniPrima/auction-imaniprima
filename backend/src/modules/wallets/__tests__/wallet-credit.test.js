const { Prisma } = require('@prisma/client');
const { MAX_MONEY } = require('../../../utils/money');
const { creditWallet } = require('../wallet-credit');

describe('Guarded wallet returns', () => {
  it('only credits when the resulting balance fits the same money boundary', async () => {
    const tx = { wallet: { update: jest.fn().mockResolvedValue({ id: 'wallet', balance: 1200 }) } };
    await creditWallet(tx, 'wallet', new Prisma.Decimal(200));
    const where = tx.wallet.update.mock.calls[0][0].where;
    expect(where.id).toBe('wallet');
    expect(where.balance.lte.toString()).toBe(new Prisma.Decimal(MAX_MONEY).sub(200).toString());
  });
  it('turns a legacy full wallet into an actionable conflict instead of decimal overflow', async () => {
    const tx = { wallet: { update: jest.fn().mockRejectedValue({ code: 'P2025' }) } };
    await expect(creditWallet(tx, 'wallet', new Prisma.Decimal(200))).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('belum memiliki ruang')
    });
    expect(tx.wallet.update).toHaveBeenCalledTimes(1);
  });
});
