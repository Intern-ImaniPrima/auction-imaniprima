function decimalToNumber(value) {
  if (value === null || value === undefined) {
    return null;
  }

  return Number(value);
}

function serializeUserSummary(user) {
  if (!user) {
    return null;
  }

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    verificationStatus: user.verificationStatus
  };
}

function serializeWalletSummary(wallet) {
  if (!wallet) {
    return null;
  }

  return {
    id: wallet.id,
    userId: wallet.userId,
    balance: decimalToNumber(wallet.balance),
    currency: wallet.currency
  };
}

function serializeOrderSummary(order) {
  if (!order) {
    return null;
  }

  return {
    id: order.id,
    orderType: order.orderType,
    buyerId: order.buyerId,
    vendorId: order.vendorId,
    amount: decimalToNumber(order.amount),
    currency: order.currency,
    status: order.status,
    paymentExpiresAt: order.paymentExpiresAt
  };
}

function serializeRentalOrderSummary(rentalOrder) {
  if (!rentalOrder) {
    return null;
  }

  return {
    id: rentalOrder.id,
    buyerId: rentalOrder.buyerId,
    vendorId: rentalOrder.vendorId,
    assetId: rentalOrder.assetId,
    availabilityId: rentalOrder.availabilityId,
    priceAmount: decimalToNumber(rentalOrder.priceAmount),
    currency: rentalOrder.currency,
    status: rentalOrder.status,
    paymentExpiresAt: rentalOrder.paymentExpiresAt
  };
}

function serializePayment(payment) {
  return {
    id: payment.id,
    payerId: payment.payerId,
    walletId: payment.walletId,
    markedPaidById: payment.markedPaidById,
    targetType: payment.targetType,
    simulationMode: payment.simulationMode,
    orderId: payment.orderId,
    rentalOrderId: payment.rentalOrderId,
    amount: decimalToNumber(payment.amount),
    currency: payment.currency,
    status: payment.status,
    paidAt: payment.paidAt,
    markedPaidNote: payment.markedPaidNote,
    failedReason: payment.failedReason,
    receiptNumber: payment.receiptNumber,
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt,
    payer: serializeUserSummary(payment.payer),
    wallet: serializeWalletSummary(payment.wallet),
    markedPaidBy: serializeUserSummary(payment.markedPaidBy),
    order: serializeOrderSummary(payment.order),
    rentalOrder: serializeRentalOrderSummary(payment.rentalOrder)
  };
}

const paymentInclude = {
  payer: {
    select: {
      id: true,
      name: true,
      email: true,
      verificationStatus: true
    }
  },
  wallet: true,
  markedPaidBy: {
    select: {
      id: true,
      name: true,
      email: true,
      verificationStatus: true
    }
  },
  order: true,
  rentalOrder: true
};

module.exports = {
  paymentInclude,
  serializePayment
};
