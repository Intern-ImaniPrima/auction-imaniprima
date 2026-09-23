const { z } = require('zod');

const fulfillmentTargetParamsSchema = z.object({
  id: z.string().uuid()
});

const fulfillmentEvidenceParamsSchema = z.object({
  id: z.string().uuid(),
  evidenceId: z.string().uuid()
});

const uploadFulfillmentEvidenceSchema = z
  .object({
    note: z.string().trim().min(3).max(500).optional()
  })
  .default({});

module.exports = {
  fulfillmentEvidenceParamsSchema,
  fulfillmentTargetParamsSchema,
  uploadFulfillmentEvidenceSchema
};
