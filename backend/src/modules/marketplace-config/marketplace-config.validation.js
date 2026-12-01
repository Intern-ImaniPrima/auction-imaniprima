const { z } = require('zod');
const { positiveMoneySchema } = require('../../utils/money');

const { MARKETPLACE_MODES } = require('../../constants/marketplace');
const { PAYMENT_SIMULATION_MODES } = require('../../constants/payments');

const marketplaceModeValues = Object.values(MARKETPLACE_MODES);
const paymentSimulationModeValues = Object.values(PAYMENT_SIMULATION_MODES);

function normalizeCurrency(value) {
  return value.trim().toUpperCase();
}

const updateMarketplaceConfigSchema = z
  .object({
    listingApprovalRequired: z.boolean().optional(),
    sellerKybRequired: z.boolean().optional(),
    buyerKycRequired: z.boolean().optional(),
    buyerKycThresholdAmount: positiveMoneySchema.nullable().optional(),
    marketplaceMode: z.enum(marketplaceModeValues).optional(),
    defaultCurrency: z
      .string()
      .trim()
      .regex(/^[a-z]{3}$/i)
      .transform(normalizeCurrency)
      .optional(),
    paymentSimulationMode: z.enum(paymentSimulationModeValues).optional()
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required'
  });

module.exports = {
  updateMarketplaceConfigSchema
};
