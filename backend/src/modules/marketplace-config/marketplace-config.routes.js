const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateBody } = require('../../middlewares/validate.middleware');
const marketplaceConfigController = require('./marketplace-config.controller');
const { updateMarketplaceConfigSchema } = require('./marketplace-config.validation');

const router = express.Router();

router.use(authenticate);
router.use(authorizeRoles(ROLES.ADMIN));

router.get('/', marketplaceConfigController.get);
router.patch('/', validateBody(updateMarketplaceConfigSchema), marketplaceConfigController.update);

module.exports = router;
