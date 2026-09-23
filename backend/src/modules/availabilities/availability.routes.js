const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const availabilityController = require('./availability.controller');
const {
  assetAvailabilityParamsSchema,
  availabilityIdParamsSchema,
  createAvailabilitySchema,
  listAvailabilityQuerySchema,
  updateAvailabilitySchema
} = require('./availability.validation');

const router = express.Router({
  mergeParams: true
});

router.use(authenticate);

router.post(
  '/',
  authorizeRoles(ROLES.VENDOR),
  validateParams(assetAvailabilityParamsSchema),
  validateBody(createAvailabilitySchema),
  availabilityController.create
);
router.get(
  '/',
  validateParams(assetAvailabilityParamsSchema),
  validateQuery(listAvailabilityQuerySchema),
  availabilityController.list
);
router.patch(
  '/:availabilityId',
  validateParams(availabilityIdParamsSchema),
  validateBody(updateAvailabilitySchema),
  availabilityController.update
);
router.patch(
  '/:availabilityId/cancel',
  validateParams(availabilityIdParamsSchema),
  availabilityController.cancel
);

module.exports = router;
