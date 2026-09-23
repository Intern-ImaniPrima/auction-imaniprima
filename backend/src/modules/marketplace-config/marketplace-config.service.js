const prisma = require('../../config/prisma');
const HttpError = require('../../utils/http-error');
const auditLogService = require('../audit-logs/audit-log.service');
const { serializeMarketplaceConfig } = require('./marketplace-config.serializer');

const DEFAULT_CONFIG = Object.freeze({
  listingApprovalRequired: true,
  sellerKybRequired: true,
  buyerKycRequired: false,
  buyerKycThresholdAmount: null,
  marketplaceMode: 'MULTI_SELLER',
  defaultCurrency: 'IDR',
  paymentSimulationMode: 'WALLET'
});

async function assertDefaultCurrencyCanChange(existingConfig, payload) {
  if (!payload.defaultCurrency || payload.defaultCurrency === existingConfig.defaultCurrency) {
    return;
  }

  const currencyBoundRecords = await Promise.all([
    prisma.wallet.findFirst({ select: { id: true } }),
    prisma.assetAvailability.findFirst({ select: { id: true } }),
    prisma.serviceRequest.findFirst({ select: { id: true } }),
    prisma.auction.findFirst({ select: { id: true } }),
    prisma.bid.findFirst({ select: { id: true } }),
    prisma.order.findFirst({ select: { id: true } }),
    prisma.rentalOrder.findFirst({ select: { id: true } }),
    prisma.payment.findFirst({ select: { id: true } })
  ]);

  if (currencyBoundRecords.some(Boolean)) {
    throw new HttpError(
      409,
      'Default currency cannot be changed after currency-bound marketplace data exists'
    );
  }
}

async function ensureConfig(client = prisma) {
  const existingConfig = await client.marketplaceConfig.findFirst({
    orderBy: {
      createdAt: 'asc'
    }
  });

  if (existingConfig) {
    return existingConfig;
  }

  return client.marketplaceConfig.create({
    data: DEFAULT_CONFIG
  });
}

function buildUpdateData(payload) {
  const data = {};

  if (payload.listingApprovalRequired !== undefined)
    data.listingApprovalRequired = payload.listingApprovalRequired;
  if (payload.sellerKybRequired !== undefined) data.sellerKybRequired = payload.sellerKybRequired;
  if (payload.buyerKycRequired !== undefined) data.buyerKycRequired = payload.buyerKycRequired;
  if (payload.buyerKycThresholdAmount !== undefined)
    data.buyerKycThresholdAmount = payload.buyerKycThresholdAmount;
  if (payload.marketplaceMode !== undefined) data.marketplaceMode = payload.marketplaceMode;
  if (payload.defaultCurrency !== undefined) data.defaultCurrency = payload.defaultCurrency;
  if (payload.paymentSimulationMode !== undefined) data.paymentSimulationMode = payload.paymentSimulationMode;

  return data;
}

async function get() {
  const config = await ensureConfig();

  return serializeMarketplaceConfig(config);
}

async function update(auth, payload) {
  const existingConfig = await ensureConfig();
  await assertDefaultCurrencyCanChange(existingConfig, payload);
  const updateData = buildUpdateData(payload);

  const config = await prisma.marketplaceConfig.update({
    where: {
      id: existingConfig.id
    },
    data: updateData
  });

  await auditLogService.createSafely({
    actorId: auth.userId,
    actorRole: auth.roles[0],
    action: 'MARKETPLACE_CONFIG_UPDATED',
    entityType: 'MarketplaceConfig',
    entityId: config.id,
    metadata: {
      before: serializeMarketplaceConfig(existingConfig),
      after: serializeMarketplaceConfig(config),
      changedFields: Object.keys(updateData)
    }
  });

  return serializeMarketplaceConfig(config);
}

module.exports = {
  DEFAULT_CONFIG,
  ensureConfig,
  get,
  update
};
