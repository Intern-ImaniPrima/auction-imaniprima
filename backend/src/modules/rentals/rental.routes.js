const express = require('express');

const ROLES = require('../../constants/roles');
const { PAYMENT_TARGET_TYPES } = require('../../constants/payments');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { uploadFulfillmentEvidence } = require('../../middlewares/upload.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const fulfillmentEvidenceController = require('../fulfillment-evidence/fulfillment-evidence.controller');
const {
  fulfillmentEvidenceParamsSchema,
  fulfillmentTargetParamsSchema,
  uploadFulfillmentEvidenceSchema
} = require('../fulfillment-evidence/fulfillment-evidence.validation');
const rentalController = require('./rental.controller');
const {
  acknowledgeRentalSchema,
  adminListRentalQuerySchema,
  cancelRentalSchema,
  completeRentalSchema,
  createRentalSchema,
  listAvailableSlotQuerySchema,
  listRentalCatalogQuerySchema,
  listRentalQuerySchema,
  rentalIdParamsSchema
} = require('./rental.validation');

const router = express.Router();

router.use(authenticate);

router.post('/', authorizeRoles(ROLES.BUYER), validateBody(createRentalSchema), rentalController.create);
router.get(
  '/catalog',
  authorizeRoles(ROLES.BUYER),
  validateQuery(listRentalCatalogQuerySchema),
  rentalController.listCatalog
);
router.get(
  '/available-slots',
  validateQuery(listAvailableSlotQuerySchema),
  rentalController.listAvailableSlots
);
router.get('/me', validateQuery(listRentalQuerySchema), rentalController.listMine);
router.get(
  '/',
  authorizeRoles(ROLES.ADMIN),
  validateQuery(adminListRentalQuerySchema),
  rentalController.list
);
router.get(
  '/:id/evidence',
  validateParams(fulfillmentTargetParamsSchema),
  fulfillmentEvidenceController.list(PAYMENT_TARGET_TYPES.RENTAL_ORDER)
);
router.post(
  '/:id/evidence',
  authorizeRoles(ROLES.VENDOR, ROLES.ADMIN),
  validateParams(fulfillmentTargetParamsSchema),
  uploadFulfillmentEvidence,
  validateBody(uploadFulfillmentEvidenceSchema),
  fulfillmentEvidenceController.upload(PAYMENT_TARGET_TYPES.RENTAL_ORDER)
);
router.get(
  '/:id/evidence/:evidenceId/download',
  validateParams(fulfillmentEvidenceParamsSchema),
  fulfillmentEvidenceController.download(PAYMENT_TARGET_TYPES.RENTAL_ORDER)
);
router.delete(
  '/:id/evidence/:evidenceId',
  authorizeRoles(ROLES.VENDOR, ROLES.ADMIN),
  validateParams(fulfillmentEvidenceParamsSchema),
  fulfillmentEvidenceController.remove(PAYMENT_TARGET_TYPES.RENTAL_ORDER)
);
router.get('/:id/timeline', validateParams(rentalIdParamsSchema), rentalController.listTimeline);
router.get('/:id', validateParams(rentalIdParamsSchema), rentalController.getById);
router.patch(
  '/:id/cancel',
  validateParams(rentalIdParamsSchema),
  validateBody(cancelRentalSchema),
  rentalController.cancel
);
router.patch(
  '/:id/acknowledge',
  authorizeRoles(ROLES.VENDOR),
  validateParams(rentalIdParamsSchema),
  validateBody(acknowledgeRentalSchema),
  rentalController.acknowledge
);
router.patch(
  '/:id/complete',
  authorizeRoles(ROLES.VENDOR, ROLES.ADMIN),
  validateParams(rentalIdParamsSchema),
  validateBody(completeRentalSchema),
  rentalController.complete
);

module.exports = router;
