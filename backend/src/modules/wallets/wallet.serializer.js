function decimalToNumber(value) {
  if (value === null || value === undefined) {
    return null;
  }

  return Number(value);
}

function serializeWallet(wallet) {
  return {
    id: wallet.id,
    userId: wallet.userId,
    balance: decimalToNumber(wallet.balance),
    currency: wallet.currency,
    createdAt: wallet.createdAt,
    updatedAt: wallet.updatedAt
  };
}

function serializeWalletTransaction(transaction) {
  return {
    id: transaction.id,
    walletId: transaction.walletId,
    userId: transaction.userId,
    paymentId: transaction.paymentId,
    type: transaction.type,
    status: transaction.status,
    amount: decimalToNumber(transaction.amount),
    currency: transaction.currency,
    balanceBefore: decimalToNumber(transaction.balanceBefore),
    balanceAfter: decimalToNumber(transaction.balanceAfter),
    description: transaction.description,
    referenceType: transaction.referenceType,
    referenceId: transaction.referenceId,
    createdAt: transaction.createdAt,
    user: transaction.user
      ? {
          id: transaction.user.id,
          name: transaction.user.name,
          email: transaction.user.email,
          verificationStatus: transaction.user.verificationStatus
        }
      : null
  };
}

module.exports = {
  serializeWallet,
  serializeWalletTransaction
};
