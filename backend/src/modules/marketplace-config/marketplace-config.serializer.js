function decimalToNumber(value) {
  if (value === null || value === undefined) {
    return null;
  }

  return Number(value);
}

function serializeMarketplaceConfig(config) {
  return {
    id: config.id,
    listingApprovalRequired: config.listingApprovalRequired,
    sellerKybRequired: config.sellerKybRequired,
    buyerKycRequired: config.buyerKycRequired,
    buyerKycThresholdAmount: decimalToNumber(config.buyerKycThresholdAmount),
    marketplaceMode: config.marketplaceMode,
    defaultCurrency: config.defaultCurrency,
    paymentSimulationMode: config.paymentSimulationMode,
    createdAt: config.createdAt,
    updatedAt: config.updatedAt
  };
}

module.exports = {
  serializeMarketplaceConfig
};
