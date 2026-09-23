const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const notificationController = require('./notification.controller');
const notificationOutboxController = require('./notification-outbox.controller');
const {
  listNotificationOutboxQuerySchema,
  notificationOutboxEventIdParamsSchema
} = require('./notification-outbox.validation');
const { listNotificationQuerySchema, notificationIdParamsSchema } = require('./notification.validation');

const router = express.Router();

router.use(authenticate);

router.get('/outbox/metrics', authorizeRoles(ROLES.ADMIN), notificationOutboxController.getMetrics);
router.get(
  '/outbox/events',
  authorizeRoles(ROLES.ADMIN),
  validateQuery(listNotificationOutboxQuerySchema),
  notificationOutboxController.listEvents
);
router.post(
  '/outbox/events/:id/retry',
  authorizeRoles(ROLES.ADMIN),
  validateParams(notificationOutboxEventIdParamsSchema),
  notificationOutboxController.retryFailedEvent
);
router.get('/me', validateQuery(listNotificationQuerySchema), notificationController.listMine);
router.get(
  '/',
  authorizeRoles(ROLES.ADMIN),
  validateQuery(listNotificationQuerySchema),
  notificationController.list
);
router.patch('/read-all', notificationController.markAllRead);
router.patch('/:id/read', validateParams(notificationIdParamsSchema), notificationController.markRead);

module.exports = router;
