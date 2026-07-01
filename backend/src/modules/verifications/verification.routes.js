const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const verificationController = require('./verification.controller');
const {
  listVerificationQuerySchema,
  reviewVerificationSchema,
  submitVerificationSchema,
  verificationIdParamsSchema
} = require('./verification.validation');

const router = express.Router();

router.use(authenticate);

router.post('/', validateBody(submitVerificationSchema), verificationController.submit);
router.get('/me', verificationController.getMine);
router.get('/', authorizeRoles(ROLES.ADMIN), validateQuery(listVerificationQuerySchema), verificationController.list);
router.patch(
  '/:id/review',
  authorizeRoles(ROLES.ADMIN),
  validateParams(verificationIdParamsSchema),
  validateBody(reviewVerificationSchema),
  verificationController.review
);

module.exports = router;
