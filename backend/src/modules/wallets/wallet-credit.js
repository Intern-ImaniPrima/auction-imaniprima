const { Prisma } = require('@prisma/client');
const HttpError = require('../../utils/http-error');
const { MAX_MONEY } = require('../../utils/money');

async function creditWallet(tx, walletId, amount) {
  try {
    return await tx.wallet.update({
      where: { id: walletId, balance: { lte: new Prisma.Decimal(MAX_MONEY).sub(amount) } },
      data: { balance: { increment: amount } }
    });
  } catch (error) {
    if (error?.code === 'P2025') {
      throw new HttpError(
        409,
        'Saldo wallet belum memiliki ruang untuk pengembalian ini. Gunakan saldo untuk transaksi lain atau hubungi Admin. Pesanan dan dana belum diubah.'
      );
    }
    throw error;
  }
}

module.exports = { creditWallet };
