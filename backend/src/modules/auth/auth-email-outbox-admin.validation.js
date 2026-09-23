const { z } = require('zod');

const { AUTH_EMAIL_OUTBOX_STATUSES, AUTH_EMAIL_PURPOSES } = require('../../constants/auth-email');

const authEmailOutboxStatusValues = Object.values(AUTH_EMAIL_OUTBOX_STATUSES);
const authEmailPurposeValues = Object.values(AUTH_EMAIL_PURPOSES);

const listAuthEmailOutboxQuerySchema = z.object({
  status: z.enum(authEmailOutboxStatusValues).optional(),
  purpose: z.enum(authEmailPurposeValues).optional(),
  userId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

module.exports = {
  listAuthEmailOutboxQuerySchema
};
