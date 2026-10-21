const express = require('express');
const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const controller = require('./inventory-pool.controller');
const {
  createSchema,
  updateSchema,
  listSchema,
  idSchema,
  linkSchema
} = require('./inventory-pool.validation');

const router = express.Router();
router.use(authenticate, authorizeRoles(ROLES.VENDOR, ROLES.ADMIN));
router.get('/', validateQuery(listSchema), controller.list);
router.post('/', validateBody(createSchema), controller.create);
router.get('/:id', validateParams(idSchema), controller.get);
router.patch('/:id', validateParams(idSchema), validateBody(updateSchema), controller.update);
router.post('/:id/listings', validateParams(idSchema), validateBody(linkSchema), controller.link);
module.exports = router;
