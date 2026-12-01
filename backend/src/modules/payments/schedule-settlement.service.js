const { Prisma } = require('@prisma/client');
const {
  PAYMENT_STATUSES,
  PAYMENT_SIMULATION_MODES,
  PAYMENT_TARGET_TYPES
} = require('../../constants/payments');
const { WALLET_TRANSACTION_STATUSES, WALLET_TRANSACTION_TYPES } = require('../../constants/wallets');
const HttpError = require('../../utils/http-error');
const { creditWallet } = require('../wallets/wallet-credit');

// The caller owns the order/reservation transaction; pricing remains specific to each booking flow.
async function settleScheduleDifference(tx, order, difference, { targetType, unchangedMessage, noun }) {
  if (difference.eq(0)) return unchangedMessage;
  const label = `${order.currency} ${Number(difference.abs())}`;
  const payment = await tx.payment.findFirst({
    where: {
      [targetType === PAYMENT_TARGET_TYPES.AUCTION_ORDER ? 'orderId' : 'rentalOrderId']: order.id,
      status: PAYMENT_STATUSES.SUCCEEDED
    }
  });
  if (payment?.simulationMode !== PAYMENT_SIMULATION_MODES.WALLET || !payment.walletId) {
    return `Selisih ${label} dicatat untuk diselesaikan di luar wallet.`;
  }
  let wallet;
  if (difference.gt(0)) {
    const debited = await tx.wallet.updateMany({
      where: { id: payment.walletId, balance: { gte: difference } },
      data: { balance: { decrement: difference } }
    });
    if (debited.count !== 1) {
      throw new HttpError(
        409,
        `Saldo wallet Buyer kurang untuk selisih ${label}. Isi saldo lalu terima pengajuan lagi.`
      );
    }
    wallet = await tx.wallet.findUnique({ where: { id: payment.walletId } });
  } else {
    wallet = await creditWallet(tx, payment.walletId, difference.abs());
  }
  await tx.walletTransaction.create({
    data: {
      walletId: wallet.id,
      userId: order.buyerId,
      paymentId: payment.id,
      type: difference.gt(0) ? WALLET_TRANSACTION_TYPES.PAYMENT : WALLET_TRANSACTION_TYPES.REFUND,
      status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
      amount: difference.abs(),
      currency: order.currency,
      balanceBefore: new Prisma.Decimal(wallet.balance).add(difference),
      balanceAfter: wallet.balance,
      description: difference.gt(0)
        ? `Selisih perubahan jadwal ${noun}`
        : `Pengembalian selisih perubahan jadwal ${noun}`,
      referenceType: targetType,
      referenceId: order.id
    }
  });
  return difference.gt(0)
    ? `Selisih ${label} dibayar dari wallet Buyer.`
    : `Selisih ${label} dikembalikan ke wallet Buyer.`;
}

module.exports = { settleScheduleDifference };
