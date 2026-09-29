const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const serviceRequestController = require('./service-request.controller');
const {
  createServiceRequestSchema,
  listBuyerRequestWorkspaceQuerySchema,
  listServiceRequestQuerySchema,
  serviceRequestIdParamsSchema,
  updateServiceRequestSchema
} = require('./service-request.validation');

const router = express.Router();

router.use(authenticate);

router.post(
  '/',
  authorizeRoles(ROLES.BUYER),
  validateBody(createServiceRequestSchema),
  serviceRequestController.create
);
router.get(
  '/me/workspace',
  authorizeRoles(ROLES.BUYER),
  validateQuery(listBuyerRequestWorkspaceQuerySchema),
  serviceRequestController.listMyWorkspace
);
router.get(
  '/me',
  authorizeRoles(ROLES.BUYER),
  validateQuery(listServiceRequestQuerySchema),
  serviceRequestController.listMine
);
router.get(
  '/',
  authorizeRoles(ROLES.VENDOR, ROLES.ADMIN),
  validateQuery(listServiceRequestQuerySchema),
  serviceRequestController.list
);
router.get('/:id', validateParams(serviceRequestIdParamsSchema), serviceRequestController.getById);
router.patch(
  '/:id',
  validateParams(serviceRequestIdParamsSchema),
  validateBody(updateServiceRequestSchema),
  serviceRequestController.update
);
router.patch('/:id/open', validateParams(serviceRequestIdParamsSchema), serviceRequestController.open);
router.patch('/:id/cancel', validateParams(serviceRequestIdParamsSchema), serviceRequestController.cancel);

module.exports = router;
