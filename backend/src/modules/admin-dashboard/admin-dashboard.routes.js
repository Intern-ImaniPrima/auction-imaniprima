const express = require('express');

const ROLES = require('../../constants/roles');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { requireIdempotencyKey } = require('../../middlewares/idempotency.middleware');
const { validateBody, validateQuery } = require('../../middlewares/validate.middleware');
const authEmailOutboxAdminController = require('../auth/auth-email-outbox-admin.controller');
const { listAuthEmailOutboxQuerySchema } = require('../auth/auth-email-outbox-admin.validation');
const adminDashboardController = require('./admin-dashboard.controller');
const storageCleanupController = require('./storage-cleanup.controller');
const {
  listStorageCleanupRunsQuerySchema,
  storageCleanupBodySchema
} = require('./storage-cleanup.validation');
const storageDiagnosticsController = require('./storage-diagnostics.controller');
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
  '/operations/auth-email-outbox/events',
  validateQuery(listAuthEmailOutboxQuerySchema),
  authEmailOutboxAdminController.listEvents
);
router.get('/operations/auth-email-outbox/metrics', authEmailOutboxAdminController.getMetrics);
router.get(
  '/operations/storage/cleanup-runs',
  validateQuery(listStorageCleanupRunsQuerySchema),
  storageCleanupController.listRuns
);
router.post(
  '/operations/storage/cleanup/dry-run',
  validateBody(storageCleanupBodySchema),
  storageCleanupController.dryRun
);
router.post(
  '/operations/storage/cleanup',
  requireIdempotencyKey,
  validateBody(storageCleanupBodySchema),
  storageCleanupController.cleanup
);
router.get('/operations/storage', storageDiagnosticsController.getDiagnostics);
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
router.get(
  '/reports/marketplace',
  validateQuery(dashboardSummaryQuerySchema),
  adminDashboardController.getMarketplaceReport
);
router.get(
  '/reports/timeseries',
  validateQuery(timeseriesReportQuerySchema),
  adminDashboardController.getTimeseriesReport
);
router.get('/summary', validateQuery(dashboardSummaryQuerySchema), adminDashboardController.getSummary);

module.exports = router;
