const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { requireIdempotencyKey } = require('../../middlewares/idempotency.middleware');
const { validateBody, validateQuery } = require('../../middlewares/validate.middleware');
const walletController = require('./wallet.controller');
const { listWalletTransactionQuerySchema, topUpWalletSchema } = require('./wallet.validation');

const router = express.Router();

router.use(authenticate);

router.get('/me', walletController.getMine);
router.post('/top-ups', requireIdempotencyKey, validateBody(topUpWalletSchema), walletController.topUp);
router.get(
  '/transactions/all',
  authorizeRoles(ROLES.ADMIN),
  validateQuery(listWalletTransactionQuerySchema),
  walletController.listAllTransactions
);
router.get(
  '/transactions',
  validateQuery(listWalletTransactionQuerySchema),
  walletController.listTransactions
);

module.exports = router;
