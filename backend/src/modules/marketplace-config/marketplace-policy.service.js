const ROLES = require('../../constants/roles');
const { ASSET_STATUSES } = require('../../constants/assets');
const { USER_VERIFICATION_STATUSES } = require('../../constants/users');
const HttpError = require('../../utils/http-error');
const marketplaceConfigService = require('./marketplace-config.service');

function assertBuyerRole(user) {
  if (!user?.roles?.includes(ROLES.BUYER)) {
    throw new HttpError(403, 'Buyer role is required');
  }
}

function assertSellerRole(user) {
  if (!user?.roles?.includes(ROLES.VENDOR)) {
    throw new HttpError(403, 'Seller role is required');
  }
}

function normalizePolicyAmount(value) {
  if (value === null || value === undefined) {
    return null;
  }

  const amount = Number(value);

  if (!Number.isFinite(amount) || amount < 0) {
    throw new TypeError('Marketplace policy amount must be a non-negative number');
  }

  return amount;
}

function normalizePolicyCurrency(value) {
  if (typeof value !== 'string' || value.trim().length !== 3) {
    throw new TypeError('Marketplace policy currency must be a three-letter code');
  }

  return value.trim().toUpperCase();
}

function resolveConfiguredCurrency(config, currency) {
  const defaultCurrency = normalizePolicyCurrency(config.defaultCurrency);
  const resolvedCurrency = currency ? normalizePolicyCurrency(currency) : defaultCurrency;

  if (resolvedCurrency !== defaultCurrency) {
    throw new HttpError(400, `Currency must match marketplace default currency ${defaultCurrency}`);
  }

  return resolvedCurrency;
}

async function resolveMarketplaceCurrency(currency = null, config = null) {
  const resolvedConfig = config || (await marketplaceConfigService.ensureConfig());

  return resolveConfiguredCurrency(resolvedConfig, currency);
}

function requiresBuyerKyc(config, transactionAmount) {
  if (config.buyerKycRequired) {
    return true;
  }

  const thresholdAmount = normalizePolicyAmount(config.buyerKycThresholdAmount);
  const amount = normalizePolicyAmount(transactionAmount);

  return thresholdAmount !== null && amount !== null && amount >= thresholdAmount;
}

async function assertBuyerEligible(
  user,
  transactionAmount = null,
  transactionCurrency = null,
  config = null
) {
  assertBuyerRole(user);

  const resolvedConfig = config || (await marketplaceConfigService.ensureConfig());

  if (transactionCurrency) {
    resolveConfiguredCurrency(resolvedConfig, transactionCurrency);
  }

  if (
    requiresBuyerKyc(resolvedConfig, transactionAmount) &&
    user.verificationStatus !== USER_VERIFICATION_STATUSES.VERIFIED
  ) {
    throw new HttpError(403, 'Buyer account must be verified before continuing this transaction');
  }

  return resolvedConfig;
}

async function assertSellerEligible(user, marketplaceConfig = null) {
  assertSellerRole(user);

  const config = marketplaceConfig || (await marketplaceConfigService.ensureConfig());

  if (config.sellerKybRequired && user.verificationStatus !== USER_VERIFICATION_STATUSES.VERIFIED) {
    throw new HttpError(403, 'Seller account must be verified before managing marketplace supply');
  }

  return config;
}

function resolveListingSubmissionStatus(config) {
  return config.listingApprovalRequired ? ASSET_STATUSES.PENDING_APPROVAL : ASSET_STATUSES.ACTIVE;
}

module.exports = {
  assertBuyerEligible,
  assertBuyerRole,
  assertSellerEligible,
  assertSellerRole,
  resolveListingSubmissionStatus,
  resolveMarketplaceCurrency
};
