const express = require('express');
const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const controller = require('./inventory-maintenance.controller');
const {
  paramsSchema,
  querySchema,
  createSchema,
  cancelSchema
} = require('./inventory-maintenance.validation');

const router = express.Router({ mergeParams: true });
router.use(authenticate, authorizeRoles(ROLES.VENDOR, ROLES.ADMIN));
router.get('/', validateParams(paramsSchema), validateQuery(querySchema), controller.list);
router.post('/', validateParams(paramsSchema), validateBody(createSchema), controller.create);
router.patch(
  '/:maintenanceId/cancel',
  validateParams(paramsSchema),
  validateBody(cancelSchema),
  controller.cancel
);

module.exports = router;
