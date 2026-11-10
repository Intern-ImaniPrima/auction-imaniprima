const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const auctionController = require('./auction.controller');
const {
  auctionIdParamsSchema,
  allocationPreviewSchema,
  createAuctionSchema,
  listAuctionQuerySchema,
  listSellerOpportunityQuerySchema,
  selectAuctionWinnerSchema,
  updateAuctionSchema
} = require('./auction.validation');

const router = express.Router();

router.use(authenticate);

router.post(
  '/',
  authorizeRoles(ROLES.BUYER, ROLES.VENDOR),
  validateBody(createAuctionSchema),
  auctionController.create
);
router.get('/', validateQuery(listAuctionQuerySchema), auctionController.list);
router.get('/me', validateQuery(listAuctionQuerySchema), auctionController.listMine);
router.get(
  '/opportunities',
  authorizeRoles(ROLES.VENDOR),
  validateQuery(listSellerOpportunityQuerySchema),
  auctionController.listSellerOpportunities
);
router.get('/:id', validateParams(auctionIdParamsSchema), auctionController.getById);
router.patch(
  '/:id',
  validateParams(auctionIdParamsSchema),
  validateBody(updateAuctionSchema),
  auctionController.update
);
router.patch('/:id/publish', validateParams(auctionIdParamsSchema), auctionController.publish);
router.patch('/:id/cancel', validateParams(auctionIdParamsSchema), auctionController.cancel);
router.post(
  '/:id/allocation-preview',
  authorizeRoles(ROLES.BUYER),
  validateParams(auctionIdParamsSchema),
  validateBody(allocationPreviewSchema),
  auctionController.previewAllocation
);
router.post(
  '/:id/allocations',
  authorizeRoles(ROLES.BUYER),
  validateParams(auctionIdParamsSchema),
  validateBody(allocationPreviewSchema),
  auctionController.confirmAllocation
);
router.patch(
  '/:id/select-winner',
  authorizeRoles(ROLES.BUYER, ROLES.ADMIN),
  validateParams(auctionIdParamsSchema),
  validateBody(selectAuctionWinnerSchema),
  auctionController.selectWinner
);
router.patch('/:id/close', validateParams(auctionIdParamsSchema), auctionController.close);

module.exports = router;
