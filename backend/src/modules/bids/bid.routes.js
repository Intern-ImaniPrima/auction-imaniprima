const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const bidController = require('./bid.controller');
const {
  bidIdParamsSchema,
  createBidSchema,
  listBidQuerySchema,
  listMyBidQuerySchema
} = require('./bid.validation');

const router = express.Router();

router.use(authenticate);

router.post(
  '/',
  authorizeRoles(ROLES.BUYER, ROLES.VENDOR),
  validateBody(createBidSchema),
  bidController.create
);
router.get('/me', validateQuery(listMyBidQuerySchema), bidController.listMine);
router.get('/', validateQuery(listBidQuerySchema), bidController.list);
router.get('/:id', validateParams(bidIdParamsSchema), bidController.getById);
router.patch('/:id/withdraw', validateParams(bidIdParamsSchema), bidController.withdraw);

module.exports = router;
