const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const assetController = require('./asset.controller');
const {
  assetIdParamsSchema,
  createAssetSchema,
  listAssetQuerySchema,
  reviewAssetSchema,
  updateAssetSchema
} = require('./asset.validation');

const router = express.Router();

router.use(authenticate);

router.post('/', authorizeRoles(ROLES.VENDOR), validateBody(createAssetSchema), assetController.create);
router.get('/', validateQuery(listAssetQuerySchema), assetController.list);
router.get('/me', authorizeRoles(ROLES.VENDOR), validateQuery(listAssetQuerySchema), assetController.listMine);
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
router.patch('/:id', validateParams(assetIdParamsSchema), validateBody(updateAssetSchema), assetController.update);
router.patch('/:id/archive', validateParams(assetIdParamsSchema), assetController.archive);

module.exports = router;
