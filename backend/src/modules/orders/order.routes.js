const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const orderController = require('./order.controller');
const { listOrderQuerySchema, orderIdParamsSchema } = require('./order.validation');

const router = express.Router();

router.use(authenticate);

router.get('/me', validateQuery(listOrderQuerySchema), orderController.listMine);
router.get('/', authorizeRoles(ROLES.ADMIN), validateQuery(listOrderQuerySchema), orderController.list);
router.get('/:id/timeline', validateParams(orderIdParamsSchema), orderController.listTimeline);
router.get('/:id', validateParams(orderIdParamsSchema), orderController.getById);
router.patch('/:id/cancel', validateParams(orderIdParamsSchema), orderController.cancel);
router.patch('/:id/complete', validateParams(orderIdParamsSchema), orderController.complete);

module.exports = router;
