const { z } = require('zod');

const { NOTIFICATION_OUTBOX_STATUSES } = require('../../constants/notifications');

const notificationOutboxStatusValues = Object.values(NOTIFICATION_OUTBOX_STATUSES);

const listNotificationOutboxQuerySchema = z.object({
  status: z.enum(notificationOutboxStatusValues).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const notificationOutboxEventIdParamsSchema = z.object({
  id: z.string().uuid()
});

module.exports = {
  listNotificationOutboxQuerySchema,
  notificationOutboxEventIdParamsSchema
};
