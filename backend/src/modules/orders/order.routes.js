const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const orderController = require('./order.controller');
const {
  adminListOrderQuerySchema,
  cancelOrderSchema,
  completeOrderSchema,
  listOrderQuerySchema,
  orderIdParamsSchema
} = require('./order.validation');

const router = express.Router();

router.use(authenticate);

router.get('/me', validateQuery(listOrderQuerySchema), orderController.listMine);
router.get('/', authorizeRoles(ROLES.ADMIN), validateQuery(adminListOrderQuerySchema), orderController.list);
router.get('/:id/timeline', validateParams(orderIdParamsSchema), orderController.listTimeline);
router.get('/:id', validateParams(orderIdParamsSchema), orderController.getById);
router.patch(
  '/:id/cancel',
  validateParams(orderIdParamsSchema),
  validateBody(cancelOrderSchema),
  orderController.cancel
);
router.patch(
  '/:id/complete',
  authorizeRoles(ROLES.VENDOR, ROLES.ADMIN),
  validateParams(orderIdParamsSchema),
  validateBody(completeOrderSchema),
  orderController.complete
);

module.exports = router;
