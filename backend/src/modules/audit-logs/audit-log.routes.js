const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const auditLogController = require('./audit-log.controller');
const { auditLogIdParamsSchema, listAuditLogQuerySchema } = require('./audit-log.validation');

const router = express.Router();

router.use(authenticate);
router.use(authorizeRoles(ROLES.ADMIN));

router.get('/', validateQuery(listAuditLogQuerySchema), auditLogController.list);
router.get('/:id', validateParams(auditLogIdParamsSchema), auditLogController.getById);

module.exports = router;
