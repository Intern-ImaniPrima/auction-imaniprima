const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const userController = require('./user.controller');
const {
  listUserAuditLogQuerySchema,
  listUserQuerySchema,
  updateMeSchema,
  updateUserRolesSchema,
  updateUserStatusSchema,
  userIdParamsSchema
} = require('./user.validation');

const router = express.Router();

router.use(authenticate);

router.get('/me', userController.getMe);
router.patch('/me', validateBody(updateMeSchema), userController.updateMe);
router.get('/', authorizeRoles(ROLES.ADMIN), validateQuery(listUserQuerySchema), userController.list);
router.get(
  '/:id/activity',
  authorizeRoles(ROLES.ADMIN),
  validateParams(userIdParamsSchema),
  userController.getActivitySummary
);
router.get(
  '/:id/audit-logs',
  authorizeRoles(ROLES.ADMIN),
  validateParams(userIdParamsSchema),
  validateQuery(listUserAuditLogQuerySchema),
  userController.listAuditLogs
);
router.get('/:id', authorizeRoles(ROLES.ADMIN), validateParams(userIdParamsSchema), userController.getById);
router.patch(
  '/:id/status',
  authorizeRoles(ROLES.ADMIN),
  validateParams(userIdParamsSchema),
  validateBody(updateUserStatusSchema),
  userController.updateStatus
);
router.patch(
  '/:id/roles',
  authorizeRoles(ROLES.ADMIN),
  validateParams(userIdParamsSchema),
  validateBody(updateUserRolesSchema),
  userController.updateRoles
);

module.exports = router;
