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
    throw buyerVerificationError(user, resolvedConfig, transactionAmount, transactionCurrency);
  }

  return resolvedConfig;
}

// KYC is checked again at every step that commits money (business decision 2026-11-11, mentor
// ratification pending): request, award and payment. The refusal says why and what to do next,
// with a machine-readable code so the frontend can point to the verification page.
function buyerVerificationError(user, config, transactionAmount, transactionCurrency) {
  const status = user.verificationStatus;
  const threshold = normalizePolicyAmount(config.buyerKycThresholdAmount);
  const amount = normalizePolicyAmount(transactionAmount);
  const byThreshold = !config.buyerKycRequired && threshold !== null && amount !== null;
  const currency = transactionCurrency || config.defaultCurrency || 'IDR';
  const money = (value) => {
    const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(value);
    return currency === 'IDR' ? `Rp${number}` : `${currency} ${number}`;
  };
  let message;
  if (status === USER_VERIFICATION_STATUSES.PENDING) {
    message =
      'Verifikasi identitas (KYC) Anda sedang dalam proses peninjauan. Langkah ini dapat dilanjutkan setelah verifikasi disetujui.';
  } else if (status === USER_VERIFICATION_STATUSES.REJECTED) {
    message =
      'Verifikasi identitas (KYC) Anda ditolak. Perbarui dokumen di menu Verifikasi KYC, lalu coba lagi.';
  } else if (byThreshold) {
    message = `Transaksi ${money(amount)} mencapai batas verifikasi identitas ${money(threshold)}. Lengkapi verifikasi KYC di menu Verifikasi KYC, lalu coba lagi.`;
  } else {
    message =
      'Verifikasi identitas (KYC) diperlukan untuk transaksi ini. Lengkapi verifikasi di menu Verifikasi KYC, lalu coba lagi.';
  }
  return new HttpError(403, message, {
    code: 'BUYER_VERIFICATION_REQUIRED',
    verificationStatus: status,
    ...(byThreshold ? { thresholdAmount: threshold, transactionAmount: amount, currency } : {})
  });
}

async function assertSellerEligible(user, marketplaceConfig = null) {
  assertSellerRole(user);

  const config = marketplaceConfig || (await marketplaceConfigService.ensureConfig());

  if (config.sellerKybRequired && user.verificationStatus !== USER_VERIFICATION_STATUSES.VERIFIED) {
    throw new HttpError(
      403,
      user.verificationStatus === USER_VERIFICATION_STATUSES.PENDING
        ? 'Verifikasi usaha Anda sedang dalam proses peninjauan. Produk dapat ditambahkan setelah disetujui.'
        : 'Verifikasi usaha diperlukan sebelum menambahkan produk. Lengkapi verifikasi usaha terlebih dahulu.',
      { code: 'SELLER_VERIFICATION_REQUIRED', verificationStatus: user.verificationStatus }
    );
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
