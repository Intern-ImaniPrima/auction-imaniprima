const { PAYMENT_STATUSES, PAYMENT_TARGET_TYPES } = require('../../constants/payments');
const { serializePeriods } = require('../../utils/quantity-periods');

const RECEIPT_DISCLAIMER =
  'Bukti ini berasal dari pembayaran simulasi dan tidak menunjukkan perpindahan uang nyata.';

function dateToIso(value) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function cloneJson(value) {
  if (value === null || value === undefined) {
    return null;
  }

  return JSON.parse(JSON.stringify(value));
}

function buildReceiptNumber(paymentId, paidAt) {
  const datePart = dateToIso(paidAt).slice(0, 10).replaceAll('-', '');
  const paymentPart = paymentId.replaceAll('-', '').slice(0, 12).toUpperCase();

  return `SIM-${datePart}-${paymentPart}`;
}

function serializeParty(user, fallbackName) {
  return {
    id: user.id,
    name: user.name || fallbackName,
    email: user.email
  };
}

function resolveTransactionTitle(target) {
  const snapshot = target.entity.specificationSnapshot;

  return (
    snapshot?.request?.title ||
    snapshot?.listing?.name ||
    `${target.targetType === PAYMENT_TARGET_TYPES.RENTAL_ORDER ? 'Rental' : 'Auction'} order`
  );
}

function createPaymentReceipt({
  paymentId,
  target,
  buyer,
  seller,
  simulationMode,
  amount,
  currency,
  paidAt,
  markedPaidNote = null
}) {
  const receiptNumber = buildReceiptNumber(paymentId, paidAt);

  return {
    receiptNumber,
    receiptSnapshot: {
      version: 1,
      receiptNumber,
      issuedAt: dateToIso(paidAt),
      issuer: {
        name: 'Imani Prima Marketplace',
        documentType: 'SIMULATED_PAYMENT_RECEIPT'
      },
      payment: {
        id: paymentId,
        status: PAYMENT_STATUSES.SUCCEEDED,
        simulationMode,
        amount: Number(amount),
        currency,
        paidAt: dateToIso(paidAt),
        markedPaidNote
      },
      transaction: {
        targetType: target.targetType,
        targetId: target.orderId || target.rentalOrderId,
        orderType:
          target.targetType === PAYMENT_TARGET_TYPES.RENTAL_ORDER ? 'DIRECT_RENTAL' : target.entity.orderType,
        title: resolveTransactionTitle(target),
        status: target.confirmedStatus,
        createdAt: dateToIso(target.entity.createdAt),
        notes: target.entity.notes || null,
        pricing: {
          basis: target.targetType === PAYMENT_TARGET_TYPES.RENTAL_ORDER ? 'DURATION_RATE' : 'FIXED_OFFER',
          totalAmount: Number(amount),
          bookingStartAt: target.entity.bookingStartAt ? dateToIso(target.entity.bookingStartAt) : null,
          bookingEndAt: target.entity.bookingEndAt ? dateToIso(target.entity.bookingEndAt) : null,
          unitPriceAmount:
            target.entity.unitPriceAmount == null ? null : Number(target.entity.unitPriceAmount),
          durationUnit: target.entity.durationUnit || null,
          billableUnits: target.entity.billableUnits ?? null,
          quantity: target.entity.quantity ?? 1,
          // Only an order with a deposit lists it; other receipts keep their original shape.
          ...(Number(target.depositAmount) > 0
            ? {
                rentAmount: Number(target.rentAmount ?? amount),
                depositAmount: Number(target.depositAmount ?? 0),
                depositPolicy: 'SIMULATED_RETURNED_IN_FULL_ON_COMPLETION'
              }
            : {}),
          ...serializePeriods(target.entity.specificationSnapshot?.availability)
        },
        specificationSnapshot: cloneJson(target.entity.specificationSnapshot)
      },
      parties: {
        buyer: serializeParty(buyer, 'Buyer'),
        seller: serializeParty(seller, 'Seller')
      },
      disclaimer: RECEIPT_DISCLAIMER
    }
  };
}

module.exports = {
  RECEIPT_DISCLAIMER,
  buildReceiptNumber,
  createPaymentReceipt
};
