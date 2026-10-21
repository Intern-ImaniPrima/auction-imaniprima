const { z } = require('zod');
const { positiveMoneySchema } = require('../../utils/money');

const { WALLET_TRANSACTION_STATUSES, WALLET_TRANSACTION_TYPES } = require('../../constants/wallets');

const walletTransactionTypeValues = Object.values(WALLET_TRANSACTION_TYPES);
const walletTransactionStatusValues = Object.values(WALLET_TRANSACTION_STATUSES);

function normalizeCurrency(value) {
  return value.trim().toUpperCase();
}

const topUpWalletSchema = z.object({
  amount: positiveMoneySchema,
  currency: z.string().trim().length(3).transform(normalizeCurrency).optional(),
  description: z.string().trim().min(2).max(1000).optional()
});

const listWalletTransactionQuerySchema = z.object({
  userId: z.string().uuid().optional(),
  type: z.enum(walletTransactionTypeValues).optional(),
  status: z.enum(walletTransactionStatusValues).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

module.exports = {
  listWalletTransactionQuerySchema,
  topUpWalletSchema
};
