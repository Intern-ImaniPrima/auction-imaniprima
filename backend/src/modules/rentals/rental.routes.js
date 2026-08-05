const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const rentalController = require('./rental.controller');
const {
  adminListRentalQuerySchema,
  cancelRentalSchema,
  completeRentalSchema,
  createRentalSchema,
  listAvailableSlotQuerySchema,
  listRentalQuerySchema,
  rentalIdParamsSchema
} = require('./rental.validation');

const router = express.Router();

router.use(authenticate);

router.post('/', authorizeRoles(ROLES.BUYER), validateBody(createRentalSchema), rentalController.create);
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
router.get('/:id/timeline', validateParams(rentalIdParamsSchema), rentalController.listTimeline);
router.get('/:id', validateParams(rentalIdParamsSchema), rentalController.getById);
router.patch(
  '/:id/cancel',
  validateParams(rentalIdParamsSchema),
  validateBody(cancelRentalSchema),
  rentalController.cancel
);
router.patch(
  '/:id/complete',
  authorizeRoles(ROLES.VENDOR, ROLES.ADMIN),
  validateParams(rentalIdParamsSchema),
  validateBody(completeRentalSchema),
  rentalController.complete
);

module.exports = router;
