const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { uploadListingImage } = require('../../middlewares/upload.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const assetController = require('./asset.controller');
const assetMediaController = require('./asset-media.controller');
const assetMediaService = require('./asset-media.service');
const {
  assetIdParamsSchema,
  assetMediaParamsSchema,
  createAssetSchema,
  listAssetQuerySchema,
  reorderAssetMediaSchema,
  reviewAssetSchema,
  updateAssetSchema
} = require('./asset.validation');

const router = express.Router();

router.use(authenticate);

router.post('/', authorizeRoles(ROLES.VENDOR), validateBody(createAssetSchema), assetController.create);
router.get('/', validateQuery(listAssetQuerySchema), assetController.list);
router.get(
  '/me',
  authorizeRoles(ROLES.VENDOR),
  validateQuery(listAssetQuerySchema),
  assetController.listMine
);
async function preflightListingMediaUpload(req, res, next) {
  try {
    await assetMediaService.preflightUpload(req.params.id, req.auth, req.user);
    return next();
  } catch (error) {
    return next(error);
  }
}

router.post(
  '/:id/media',
  authorizeRoles(ROLES.VENDOR),
  validateParams(assetIdParamsSchema),
  preflightListingMediaUpload,
  uploadListingImage,
  assetMediaController.upload
);
router.patch(
  '/:id/media/order',
  authorizeRoles(ROLES.VENDOR),
  validateParams(assetIdParamsSchema),
  validateBody(reorderAssetMediaSchema),
  assetMediaController.reorder
);
router.delete(
  '/:id/media/:mediaId',
  authorizeRoles(ROLES.VENDOR),
  validateParams(assetMediaParamsSchema),
  assetMediaController.remove
);
router.get('/:id', validateParams(assetIdParamsSchema), assetController.getById);
router.patch(
  '/:id/submit',
  authorizeRoles(ROLES.VENDOR),
  validateParams(assetIdParamsSchema),
  assetController.submit
);
router.patch(
  '/:id/review',
  authorizeRoles(ROLES.ADMIN),
  validateParams(assetIdParamsSchema),
  validateBody(reviewAssetSchema),
  assetController.review
);
router.patch(
  '/:id/deactivate',
  authorizeRoles(ROLES.VENDOR, ROLES.ADMIN),
  validateParams(assetIdParamsSchema),
  assetController.deactivate
);
router.patch(
  '/:id',
  validateParams(assetIdParamsSchema),
  validateBody(updateAssetSchema),
  assetController.update
);
router.patch('/:id/archive', validateParams(assetIdParamsSchema), assetController.archive);

module.exports = router;
