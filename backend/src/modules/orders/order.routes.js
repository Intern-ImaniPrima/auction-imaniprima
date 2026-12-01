const express = require('express');

const ROLES = require('../../constants/roles');
const { PAYMENT_TARGET_TYPES } = require('../../constants/payments');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { uploadFulfillmentEvidence } = require('../../middlewares/upload.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const fulfillmentEvidenceController = require('../fulfillment-evidence/fulfillment-evidence.controller');
const fulfillmentEvidenceService = require('../fulfillment-evidence/fulfillment-evidence.service');
const {
  fulfillmentEvidenceParamsSchema,
  fulfillmentTargetParamsSchema,
  uploadFulfillmentEvidenceSchema
} = require('../fulfillment-evidence/fulfillment-evidence.validation');
const orderController = require('./order.controller');
const {
  answerOrderChangeSchema,
  orderChangeParamsSchema,
  proposeOrderChangeSchema,
  acknowledgeOrderSchema,
  adminListOrderQuerySchema,
  cancelOrderSchema,
  completeOrderSchema,
  listOrderQuerySchema,
  listOrderWorkspaceQuerySchema,
  orderIdParamsSchema
} = require('./order.validation');

const router = express.Router();

router.use(authenticate);

router.get('/me/workspace', validateQuery(listOrderWorkspaceQuerySchema), orderController.listWorkspace);
router.get('/me', validateQuery(listOrderQuerySchema), orderController.listMine);
router.get('/', authorizeRoles(ROLES.ADMIN), validateQuery(adminListOrderQuerySchema), orderController.list);
router.get(
  '/:id/evidence',
  validateParams(fulfillmentTargetParamsSchema),
  fulfillmentEvidenceController.list(PAYMENT_TARGET_TYPES.AUCTION_ORDER)
);
async function preflightOrderEvidenceUpload(req, res, next) {
  try {
    await fulfillmentEvidenceService.preflightUpload(
      PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      req.params.id,
      req.auth
    );
    return next();
  } catch (error) {
    return next(error);
  }
}

router.post(
  '/:id/evidence',
  authorizeRoles(ROLES.VENDOR, ROLES.ADMIN),
  validateParams(fulfillmentTargetParamsSchema),
  preflightOrderEvidenceUpload,
  uploadFulfillmentEvidence,
  validateBody(uploadFulfillmentEvidenceSchema),
  fulfillmentEvidenceController.upload(PAYMENT_TARGET_TYPES.AUCTION_ORDER)
);
router.get(
  '/:id/evidence/:evidenceId/download',
  validateParams(fulfillmentEvidenceParamsSchema),
  fulfillmentEvidenceController.download(PAYMENT_TARGET_TYPES.AUCTION_ORDER)
);
router.delete(
  '/:id/evidence/:evidenceId',
  authorizeRoles(ROLES.VENDOR, ROLES.ADMIN),
  validateParams(fulfillmentEvidenceParamsSchema),
  fulfillmentEvidenceController.remove(PAYMENT_TARGET_TYPES.AUCTION_ORDER)
);
// Schedule changes on a paid Reverse order need the other party's consent; the service checks who may act.
router.get('/:id/change-requests', validateParams(orderIdParamsSchema), orderController.listChanges);
router.post(
  '/:id/change-requests',
  authorizeRoles(ROLES.BUYER, ROLES.VENDOR),
  validateParams(orderIdParamsSchema),
  validateBody(proposeOrderChangeSchema),
  orderController.proposeChange
);
for (const [action, handler] of [
  ['accept', 'acceptChange'],
  ['reject', 'rejectChange'],
  ['withdraw', 'withdrawChange']
]) {
  router.patch(
    `/:id/change-requests/:requestId/${action}`,
    authorizeRoles(ROLES.BUYER, ROLES.VENDOR),
    validateParams(orderChangeParamsSchema),
    validateBody(answerOrderChangeSchema),
    orderController[handler]
  );
}
router.get('/:id/timeline', validateParams(orderIdParamsSchema), orderController.listTimeline);
router.get('/:id', validateParams(orderIdParamsSchema), orderController.getById);
router.patch(
  '/:id/acknowledge',
  authorizeRoles(ROLES.VENDOR),
  validateParams(orderIdParamsSchema),
  validateBody(acknowledgeOrderSchema),
  orderController.acknowledge
);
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
