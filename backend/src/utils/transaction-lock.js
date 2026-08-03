const env = require('../config/env');
const HttpError = require('./http-error');

const PRISMA_RETRYABLE_TRANSACTION_CODES = new Set(['P2028', 'P2034']);
const POSTGRES_RETRYABLE_TRANSACTION_CODES = new Set(['40001', '40P01', '55P03']);
const AUCTION_CONTENTION_MESSAGE = 'Auction is being processed by another request. Please retry';

function resolveAuctionLockTimeout() {
  if (!Number.isFinite(env.auctionLockTimeoutMs) || env.auctionLockTimeoutMs <= 0) {
    throw new TypeError('AUCTION_LOCK_TIMEOUT_MS must be a positive number');
  }

  return `${env.auctionLockTimeoutMs}ms`;
}

function isRetryableTransactionError(error) {
  if (PRISMA_RETRYABLE_TRANSACTION_CODES.has(error?.code)) {
    return true;
  }

  if (
    [error?.code, error?.meta?.code, error?.cause?.code].some((code) =>
      POSTGRES_RETRYABLE_TRANSACTION_CODES.has(code)
    )
  ) {
    return true;
  }

  const message = typeof error?.message === 'string' ? error.message : '';

  return [...POSTGRES_RETRYABLE_TRANSACTION_CODES].some(
    (code) => message.includes(`code: "${code}"`) || message.includes(`SQLSTATE ${code}`)
  );
}

function rethrowAuctionTransactionError(error) {
  if (isRetryableTransactionError(error)) {
    throw new HttpError(409, AUCTION_CONTENTION_MESSAGE);
  }

  throw error;
}

async function lockAuctionForUpdate(client, auctionId) {
  const lockTimeout = resolveAuctionLockTimeout();

  await client.$queryRaw`SELECT set_config('lock_timeout', ${lockTimeout}, true)`;
  await client.$queryRaw`
    SELECT "id"
    FROM "auctions"
    WHERE "id" = CAST(${auctionId} AS uuid)
    FOR UPDATE
  `;
}

async function withAuctionLock(prismaClient, auctionId, operation) {
  try {
    return await prismaClient.$transaction(async (tx) => {
      await lockAuctionForUpdate(tx, auctionId);
      return operation(tx);
    });
  } catch (error) {
    return rethrowAuctionTransactionError(error);
  }
}

module.exports = {
  AUCTION_CONTENTION_MESSAGE,
  isRetryableTransactionError,
  lockAuctionForUpdate,
  rethrowAuctionTransactionError,
  withAuctionLock
};
