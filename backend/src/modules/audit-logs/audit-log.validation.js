const { z } = require('zod');

const auditLogIdParamsSchema = z.object({
  id: z.string().uuid()
});

const listAuditLogQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  action: z.string().trim().min(1).max(120).optional(),
  actorId: z.string().uuid().optional(),
  entityType: z.string().trim().min(1).max(120).optional(),
  entityId: z.string().trim().min(1).max(120).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional()
});

module.exports = {
  auditLogIdParamsSchema,
  listAuditLogQuerySchema
};
