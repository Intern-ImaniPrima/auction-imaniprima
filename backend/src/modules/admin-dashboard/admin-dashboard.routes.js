const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateQuery } = require('../../middlewares/validate.middleware');
const adminDashboardController = require('./admin-dashboard.controller');
const {
  dashboardSummaryQuerySchema,
  financeTransactionReportQuerySchema,
  paymentReportQuerySchema,
  timeseriesReportQuerySchema
} = require('./admin-dashboard.validation');

const router = express.Router();

router.use(authenticate);
router.use(authorizeRoles(ROLES.ADMIN));

router.get(
  '/reports/finance-transactions',
  validateQuery(financeTransactionReportQuerySchema),
  adminDashboardController.getFinanceTransactionsReport
);
router.get(
  '/reports/payments',
  validateQuery(paymentReportQuerySchema),
  adminDashboardController.getPaymentReport
);
router.get('/reports/marketplace', validateQuery(dashboardSummaryQuerySchema), adminDashboardController.getMarketplaceReport);
router.get('/reports/timeseries', validateQuery(timeseriesReportQuerySchema), adminDashboardController.getTimeseriesReport);
router.get('/summary', validateQuery(dashboardSummaryQuerySchema), adminDashboardController.getSummary);

module.exports = router;
