const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { uploadVerificationDocument } = require('../../middlewares/upload.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const verificationController = require('./verification.controller');
const {
  attachmentIdParamsSchema,
  listVerificationQuerySchema,
  reviewVerificationSchema,
  submitVerificationSchema,
  submitVerificationUploadSchema,
  verificationIdParamsSchema
} = require('./verification.validation');

const router = express.Router();

router.use(authenticate);

router.post('/', validateBody(submitVerificationSchema), verificationController.submit);
router.post(
  '/upload',
  uploadVerificationDocument,
  validateBody(submitVerificationUploadSchema),
  verificationController.submitWithUpload
);
router.get('/me', verificationController.getMine);
router.get(
  '/',
  authorizeRoles(ROLES.ADMIN),
  validateQuery(listVerificationQuerySchema),
  verificationController.list
);
router.get('/:id/document', validateParams(verificationIdParamsSchema), verificationController.getDocument);
router.get(
  '/:id/documents/:attachmentId',
  validateParams(attachmentIdParamsSchema),
  verificationController.getDocument
);
router.patch(
  '/:id/review',
  authorizeRoles(ROLES.ADMIN),
  validateParams(verificationIdParamsSchema),
  validateBody(reviewVerificationSchema),
  verificationController.review
);

module.exports = router;
