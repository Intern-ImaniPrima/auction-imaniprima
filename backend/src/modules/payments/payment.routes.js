const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { requireIdempotencyKey } = require('../../middlewares/idempotency.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const paymentController = require('./payment.controller');
const {
  createPaymentSchema,
  listPaymentQuerySchema,
  markPaymentPaidSchema,
  paymentIdParamsSchema,
  paymentReceiptParamsSchema
} = require('./payment.validation');

const router = express.Router();

router.use(authenticate);

router.post(
  '/',
  authorizeRoles(ROLES.BUYER),
  requireIdempotencyKey,
  validateBody(createPaymentSchema),
  paymentController.create
);
router.post(
  '/mark-as-paid',
  authorizeRoles(ROLES.ADMIN),
  requireIdempotencyKey,
  validateBody(markPaymentPaidSchema),
  paymentController.markAsPaid
);
router.get('/me', validateQuery(listPaymentQuerySchema), paymentController.listMine);
router.get('/', authorizeRoles(ROLES.ADMIN), validateQuery(listPaymentQuerySchema), paymentController.list);
router.get(
  '/receipts/:targetType/:targetId',
  validateParams(paymentReceiptParamsSchema),
  paymentController.getReceipt
);
router.get('/:id', validateParams(paymentIdParamsSchema), paymentController.getById);

module.exports = router;
