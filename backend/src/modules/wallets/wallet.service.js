const prisma = require('../../config/prisma');
const { Prisma } = require('@prisma/client');
const { MAX_MONEY, isMoney } = require('../../utils/money');
const { IDEMPOTENCY_OPERATIONS } = require('../../constants/idempotency');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const { WALLET_TRANSACTION_STATUSES, WALLET_TRANSACTION_TYPES } = require('../../constants/wallets');
const HttpError = require('../../utils/http-error');
const idempotencyService = require('../idempotency/idempotency.service');
const marketplaceConfigService = require('../marketplace-config/marketplace-config.service');
const { resolveMarketplaceCurrency } = require('../marketplace-config/marketplace-policy.service');
const notificationService = require('../notifications/notification.service');
const { serializeWallet, serializeWalletTransaction } = require('./wallet.serializer');

function normalizeCurrency(value) {
  return value.trim().toUpperCase();
}

function toNumber(value) {
  return Number(value);
}

async function ensureWalletForUser(userId, currency = null, tx = prisma) {
  const resolvedCurrency = currency || (await resolveMarketplaceCurrency());
  const normalizedCurrency = normalizeCurrency(resolvedCurrency);
  return tx.wallet.upsert({
    where: {
      userId
    },
    update: {},
    create: {
      userId,
      balance: 0,
      currency: normalizedCurrency
    }
  });
}

function assertWalletCurrency(wallet, currency) {
  if (wallet.currency !== currency) {
    throw new HttpError(400, 'Wallet currency must match transaction currency');
  }
}

async function getMine(auth) {
  const currency = await resolveMarketplaceCurrency();
  const wallet = await ensureWalletForUser(auth.userId, currency);

  return serializeWallet(wallet);
}

async function refundReserve(tx, userId, walletId) {
  const where = {
    buyerId: userId,
    status: 'CONFIRMED',
    payment: { is: { walletId, simulationMode: 'WALLET', status: 'SUCCEEDED' } }
  };
  const [rentals, orders] = await Promise.all([
    tx.rentalOrder.aggregate({ where, _sum: { priceAmount: true, depositAmount: true } }),
    tx.order.aggregate({ where, _sum: { amount: true, depositAmount: true } })
  ]);
  // A schedule reduction may return rent; completion always returns the frozen deposit.
  return new Prisma.Decimal(rentals._sum.priceAmount ?? 0)
    .add(rentals._sum.depositAmount ?? 0)
    .add(orders._sum.amount ?? 0)
    .add(orders._sum.depositAmount ?? 0);
}

async function topUp(auth, payload, idempotencyKey) {
  if (!isMoney(payload.amount))
    throw new HttpError(400, 'Nominal top up tidak valid. Gunakan maksimal 2 angka desimal.');
  return idempotencyService.execute({
    userId: auth.userId,
    operation: IDEMPOTENCY_OPERATIONS.WALLET_TOP_UP,
    key: idempotencyKey,
    payload,
    handler: async (tx) => {
      const config = await marketplaceConfigService.ensureConfig(tx);
      const currency = await resolveMarketplaceCurrency(payload.currency, config);
      const existingWallet = await ensureWalletForUser(auth.userId, currency, tx);
      assertWalletCurrency(existingWallet, currency);
      await tx.$queryRaw`SELECT id FROM wallets WHERE id = CAST(${existingWallet.id} AS uuid) FOR UPDATE`;
      const reserved = await refundReserve(tx, auth.userId, existingWallet.id);
      const maximumBeforeTopUp = new Prisma.Decimal(MAX_MONEY).sub(reserved).sub(payload.amount);
      if (maximumBeforeTopUp.lt(0))
        throw new HttpError(
          409,
          'Nominal top up terlalu besar. Ruang saldo untuk pengembalian pesanan tetap disisakan.'
        );

      let updatedWallet;
      try {
        updatedWallet = await tx.wallet.update({
          where: {
            id: existingWallet.id,
            balance: { lte: maximumBeforeTopUp.toNumber() }
          },
          data: {
            balance: {
              increment: payload.amount
            }
          }
        });
      } catch (error) {
        if (error?.code === 'P2025')
          throw new HttpError(409, 'Top up melebihi batas saldo wallet atau ruang pengembalian pesanan.');
        throw error;
      }

      const balanceAfter = toNumber(updatedWallet.balance);
      const balanceBefore = Number(new Prisma.Decimal(updatedWallet.balance).sub(payload.amount));

      await tx.walletTransaction.create({
        data: {
          walletId: existingWallet.id,
          userId: auth.userId,
          type: WALLET_TRANSACTION_TYPES.TOP_UP,
          status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
          amount: payload.amount,
          currency,
          balanceBefore,
          balanceAfter,
          description: payload.description || 'Simulated wallet top up',
          referenceType: WALLET_TRANSACTION_TYPES.TOP_UP,
          referenceId: null
        }
      });

      await notificationService.createForUser(tx, {
        userId: auth.userId,
        type: NOTIFICATION_TYPES.WALLET_TOP_UP,
        title: 'Wallet top up berhasil',
        message: `Saldo wallet bertambah ${currency} ${payload.amount}.`,
        referenceType: WALLET_TRANSACTION_TYPES.TOP_UP,
        referenceId: null
      });

      return serializeWallet(updatedWallet);
    }
  });
}

async function listTransactions(auth, query) {
  const currency = await resolveMarketplaceCurrency();
  const wallet = await ensureWalletForUser(auth.userId, currency);
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = {
    walletId: wallet.id
  };

  if (query.type) {
    where.type = query.type;
  }

  if (query.status) {
    where.status = query.status;
  }

  const [total, transactions] = await prisma.$transaction([
    prisma.walletTransaction.count({
      where
    }),
    prisma.walletTransaction.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit
    })
  ]);

  return {
    items: transactions.map(serializeWalletTransaction),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function listAllTransactions(query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = {};

  if (query.userId) {
    where.userId = query.userId;
  }

  if (query.type) {
    where.type = query.type;
  }

  if (query.status) {
    where.status = query.status;
  }

  const [total, transactions] = await prisma.$transaction([
    prisma.walletTransaction.count({
      where
    }),
    prisma.walletTransaction.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            verificationStatus: true
          }
        }
      }
    })
  ]);

  return {
    items: transactions.map(serializeWalletTransaction),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

module.exports = {
  ensureWalletForUser,
  getMine,
  listAllTransactions,
  listTransactions,
  topUp
};
