const { z } = require('zod');

const { NOTIFICATION_READ_FILTERS, NOTIFICATION_TYPES } = require('../../constants/notifications');

const notificationTypeValues = Object.values(NOTIFICATION_TYPES);
const notificationReadFilterValues = Object.values(NOTIFICATION_READ_FILTERS);

const listNotificationQuerySchema = z.object({
  userId: z.string().uuid().optional(),
  type: z.enum(notificationTypeValues).optional(),
  read: z.enum(notificationReadFilterValues).default(NOTIFICATION_READ_FILTERS.ALL),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const notificationIdParamsSchema = z.object({
  id: z.string().uuid()
});

module.exports = {
  listNotificationQuerySchema,
  notificationIdParamsSchema
};
