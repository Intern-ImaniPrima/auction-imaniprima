const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { requireIdempotencyKey } = require('../../middlewares/idempotency.middleware');
const { validateBody, validateParams } = require('../../middlewares/validate.middleware');
const orderGroupController = require('./order-group.controller');
const {
  cancelOrderGroupSchema,
  markOrderGroupPaidSchema,
  orderGroupIdParamsSchema
} = require('./order-group.validation');

const router = express.Router();

router.use(authenticate);

router.get(
  '/:id',
  authorizeRoles(ROLES.BUYER, ROLES.ADMIN),
  validateParams(orderGroupIdParamsSchema),
  orderGroupController.getById
);
router.post(
  '/:id/payments',
  authorizeRoles(ROLES.BUYER),
  requireIdempotencyKey,
  validateParams(orderGroupIdParamsSchema),
  orderGroupController.pay
);
router.post(
  '/:id/mark-as-paid',
  authorizeRoles(ROLES.ADMIN),
  requireIdempotencyKey,
  validateParams(orderGroupIdParamsSchema),
  validateBody(markOrderGroupPaidSchema),
  orderGroupController.markAsPaid
);
router.patch(
  '/:id/cancel',
  authorizeRoles(ROLES.BUYER, ROLES.ADMIN),
  validateParams(orderGroupIdParamsSchema),
  validateBody(cancelOrderGroupSchema),
  orderGroupController.cancel
);

module.exports = router;
