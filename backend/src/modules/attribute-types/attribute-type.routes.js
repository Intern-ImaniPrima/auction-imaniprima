const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateQuery } = require('../../middlewares/validate.middleware');
const attributeTypeController = require('./attribute-type.controller');
const { listAttributeTypeQuerySchema } = require('./attribute-type.validation');

const router = express.Router();

router.use(authenticate);
router.use(authorizeRoles(ROLES.ADMIN));

router.get('/', validateQuery(listAttributeTypeQuerySchema), attributeTypeController.list);

module.exports = router;
