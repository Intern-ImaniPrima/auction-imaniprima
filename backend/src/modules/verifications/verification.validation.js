const { z } = require('zod');

const {
  VERIFICATION_DECISIONS,
  VERIFICATION_DOCUMENT_TYPES,
  VERIFICATION_REQUEST_STATUSES
} = require('../../constants/verifications');

const documentTypeValues = Object.values(VERIFICATION_DOCUMENT_TYPES);
const requestStatusValues = Object.values(VERIFICATION_REQUEST_STATUSES);

const submitVerificationSchema = z.object({
  documentType: z.enum(documentTypeValues),
  documentNumber: z.string().trim().min(2).max(100).optional(),
  documentUrl: z.string().trim().url().max(500),
  companyName: z.string().trim().min(2).max(160).optional(),
  submittedNote: z.string().trim().min(2).max(1000).optional()
});

const submitVerificationUploadSchema = submitVerificationSchema.omit({ documentUrl: true }).extend({
  attachmentTypes: z.preprocess(
    (value) => (typeof value === 'string' ? [value] : value),
    z.array(z.enum(documentTypeValues)).max(3).optional()
  )
});

const listVerificationQuerySchema = z.object({
  q: z.string().trim().max(180).optional(),
  status: z.enum(requestStatusValues).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const verificationIdParamsSchema = z.object({
  id: z.string().uuid()
});

const attachmentIdParamsSchema = verificationIdParamsSchema.extend({ attachmentId: z.string().uuid() });

const reviewVerificationSchema = z
  .object({
    decision: z.enum([VERIFICATION_DECISIONS.APPROVE, VERIFICATION_DECISIONS.REJECT]),
    reviewNote: z.string().trim().min(2).max(1000).optional()
  })
  .superRefine((value, ctx) => {
    if (value.decision === VERIFICATION_DECISIONS.REJECT && !value.reviewNote) {
      ctx.addIssue({
        code: 'custom',
        path: ['reviewNote'],
        message: 'Review note is required when rejecting verification'
      });
    }
  });

module.exports = {
  attachmentIdParamsSchema,
  listVerificationQuerySchema,
  reviewVerificationSchema,
  submitVerificationSchema,
  submitVerificationUploadSchema,
  verificationIdParamsSchema
};
