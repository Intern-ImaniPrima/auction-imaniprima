const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const categoryController = require('./category.controller');
const {
  categoryAttributeListParamsSchema,
  categoryAttributeParamsSchema,
  categoryIdParamsSchema,
  createCategoryAttributeSchema,
  createCategorySchema,
  listCategoryQuerySchema,
  updateCategoryAttributeSchema,
  updateCategorySchema
} = require('./category.validation');

const router = express.Router();

router.use(authenticate);

router.post('/', authorizeRoles(ROLES.ADMIN), validateBody(createCategorySchema), categoryController.create);
router.get('/', validateQuery(listCategoryQuerySchema), categoryController.list);

router.post(
  '/:categoryId/attributes',
  authorizeRoles(ROLES.ADMIN),
  validateParams(categoryAttributeListParamsSchema),
  validateBody(createCategoryAttributeSchema),
  categoryController.createAttribute
);
router.get(
  '/:categoryId/attributes',
  validateParams(categoryAttributeListParamsSchema),
  categoryController.listAttributes
);
router.patch(
  '/:categoryId/attributes/:attributeId',
  authorizeRoles(ROLES.ADMIN),
  validateParams(categoryAttributeParamsSchema),
  validateBody(updateCategoryAttributeSchema),
  categoryController.updateAttribute
);
router.delete(
  '/:categoryId/attributes/:attributeId',
  authorizeRoles(ROLES.ADMIN),
  validateParams(categoryAttributeParamsSchema),
  categoryController.removeAttribute
);

router.get('/:id', validateParams(categoryIdParamsSchema), categoryController.getById);
router.patch(
  '/:id',
  authorizeRoles(ROLES.ADMIN),
  validateParams(categoryIdParamsSchema),
  validateBody(updateCategorySchema),
  categoryController.update
);
router.patch(
  '/:id/archive',
  authorizeRoles(ROLES.ADMIN),
  validateParams(categoryIdParamsSchema),
  categoryController.archive
);

module.exports = router;
