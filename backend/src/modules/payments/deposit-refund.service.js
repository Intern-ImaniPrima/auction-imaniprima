const { Prisma } = require('@prisma/client');
const {
  PAYMENT_SIMULATION_MODES,
  PAYMENT_STATUSES,
  PAYMENT_TARGET_TYPES
} = require('../../constants/payments');
const { WALLET_TRANSACTION_STATUSES, WALLET_TRANSACTION_TYPES } = require('../../constants/wallets');

const TARGETS = {
  [PAYMENT_TARGET_TYPES.RENTAL_ORDER]: { model: 'rentalOrder', paymentKey: 'rentalOrderId' },
  [PAYMENT_TARGET_TYPES.AUCTION_ORDER]: { model: 'order', paymentKey: 'orderId' }
};

// The simulated deposit goes back in full when the order completes: no deduction, penalty or
// dispute in this scope. A wallet payment gets it back in the wallet; a payment an Admin marked as
// paid outside the wallet only records the return. Returns the note for the timeline, or null.
async function refundDeposit(tx, targetType, order, now) {
  const target = TARGETS[targetType];
  const deposit = new Prisma.Decimal(order.depositAmount ?? 0);
  if (!target || deposit.lte(0) || order.depositRefundedAt) return null;
  const marked = await tx[target.model].updateMany({
    where: { id: order.id, depositRefundedAt: null },
    data: { depositRefundedAt: now }
  });
  if (marked.count !== 1) return null;
  const payment = await tx.payment.findFirst({
    where: { [target.paymentKey]: order.id, status: PAYMENT_STATUSES.SUCCEEDED }
  });
  const amountLabel = `${order.currency} ${Number(deposit)}`;
  if (payment?.simulationMode !== PAYMENT_SIMULATION_MODES.WALLET || !payment.walletId) {
    return `Deposit ${amountLabel} dicatat dikembalikan penuh (pembayaran ditandai lunas di luar wallet).`;
  }
  const wallet = await tx.wallet.update({
    where: { id: payment.walletId },
    data: { balance: { increment: deposit } }
  });
  await tx.walletTransaction.create({
    data: {
      walletId: wallet.id,
      userId: order.buyerId,
      paymentId: payment.id,
      type: WALLET_TRANSACTION_TYPES.REFUND,
      status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
      amount: deposit,
      currency: order.currency,
      balanceBefore: new Prisma.Decimal(wallet.balance).sub(deposit),
      balanceAfter: wallet.balance,
      description: 'Pengembalian deposit simulasi',
      referenceType: targetType,
      referenceId: order.id
    }
  });
  return `Deposit ${amountLabel} dikembalikan penuh ke wallet Buyer.`;
}

module.exports = { refundDeposit };
