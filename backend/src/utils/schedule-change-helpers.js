const { Prisma } = require('@prisma/client');
const prisma = require('../config/prisma');
const HttpError = require('./http-error');
const { isRetryableTransactionError } = require('./transaction-lock');

const CHANGE_STATUSES = Object.freeze({
  PENDING: 'PENDING',
  ACCEPTED: 'ACCEPTED',
  REJECTED: 'REJECTED',
  WITHDRAWN: 'WITHDRAWN'
});

function money(value) {
  return new Prisma.Decimal(value ?? 0);
}

async function changeTransaction(operation) {
  try {
    return await prisma.$transaction(operation);
  } catch (error) {
    if (isRetryableTransactionError(error)) {
      throw new HttpError(409, 'Pesanan sedang diperbarui. Muat ulang dan coba kembali.');
    }
    throw error;
  }
}

function partyOf(entity, auth) {
  if (entity.buyerId === auth.userId) return 'BUYER';
  if (entity.vendorId === auth.userId) return 'SELLER';
  return null;
}

module.exports = {
  CHANGE_STATUSES,
  money,
  changeTransaction,
  partyOf
};
