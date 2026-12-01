const mockAuthState = {
  userId: '11111111-1111-4111-8111-111111111111',
  roles: ['ADMIN']
};

jest.mock('../../../middlewares/auth.middleware', () => ({
  authenticateMfaEnrollment: jest.requireActual('../../../middlewares/auth.middleware')
    .authenticateMfaEnrollment,
  authenticate: (req, res, next) => {
    req.auth = {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    };
    req.user = {
      id: mockAuthState.userId,
      roles: mockAuthState.roles
    };
    next();
  },
  authorizeRoles:
    (...allowedRoles) =>
    (req, res, next) => {
      const HttpError = require('../../../utils/http-error');
      const hasAllowedRole = req.auth.roles.some((role) => allowedRoles.includes(role));

      if (!hasAllowedRole) {
        return next(new HttpError(403, 'Insufficient role permission'));
      }

      return next();
    }
}));

jest.mock('../admin-dashboard.service', () => ({
  getFinanceTransactionsReport: jest.fn(),
  getMarketplaceReport: jest.fn(),
  getPaymentReport: jest.fn(),
  getTimeseriesReport: jest.fn(),
  getSummary: jest.fn()
}));

jest.mock('../storage-diagnostics.service', () => ({
  getDiagnostics: jest.fn()
}));

jest.mock('../storage-cleanup.service', () => ({
  cleanup: jest.fn(),
  dryRun: jest.fn(),
  listRuns: jest.fn()
}));

jest.mock('../../auth/auth-email-outbox-admin.service', () => ({
  getMetrics: jest.fn(),
  listEvents: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const { AUTH_EMAIL_OUTBOX_STATUSES, AUTH_EMAIL_PURPOSES } = require('../../../constants/auth-email');
const authEmailOutboxAdminService = require('../../auth/auth-email-outbox-admin.service');
const adminDashboardService = require('../admin-dashboard.service');
const storageCleanupService = require('../storage-cleanup.service');
const storageDiagnosticsService = require('../storage-diagnostics.service');

describe('Admin dashboard routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.userId = '11111111-1111-4111-8111-111111111111';
    mockAuthState.roles = ['ADMIN'];
  });

  it('retrieves dashboard summary for admin users', async () => {
    adminDashboardService.getSummary.mockResolvedValue({
      users: {
        total: 6
      },
      actionQueue: {
        total: 3
      },
      operations: {
        authEmailOutbox: {
          status: 'HEALTHY',
          alerts: []
        },
        notificationOutbox: {
          status: 'HEALTHY',
          alerts: []
        }
      }
    });

    const response = await request(app).get(
      '/api/v1/admin/dashboard/summary?from=2026-07-01T00:00:00.000Z&to=2026-07-13T00:00:00.000Z'
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Admin dashboard summary retrieved successfully');
    expect(response.body.data.operations.authEmailOutbox.status).toBe('HEALTHY');
    expect(response.body.data.operations.notificationOutbox.status).toBe('HEALTHY');
    expect(adminDashboardService.getSummary).toHaveBeenCalledWith({
      from: new Date('2026-07-01T00:00:00.000Z'),
      to: new Date('2026-07-13T00:00:00.000Z')
    });
  });

  it('returns auth email outbox metrics for admin users', async () => {
    authEmailOutboxAdminService.getMetrics.mockResolvedValue({
      total: 4,
      byStatus: {
        PENDING: 1,
        PROCESSING: 0,
        SENT: 2,
        FAILED: 1
      },
      duePending: 1,
      expiredPending: 0
    });

    const response = await request(app).get('/api/v1/admin/dashboard/operations/auth-email-outbox/metrics');

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Auth email outbox metrics retrieved successfully');
    expect(response.body.data.byStatus.FAILED).toBe(1);
    expect(authEmailOutboxAdminService.getMetrics).toHaveBeenCalledTimes(1);
  });

  it('lists filtered auth email outbox events for admin users', async () => {
    const userId = '22222222-2222-4222-8222-222222222222';
    authEmailOutboxAdminService.listEvents.mockResolvedValue({
      items: [],
      meta: {
        page: 2,
        limit: 5,
        total: 0,
        totalPages: 0
      }
    });

    const response = await request(app).get(
      `/api/v1/admin/dashboard/operations/auth-email-outbox/events?status=${AUTH_EMAIL_OUTBOX_STATUSES.FAILED}&purpose=${AUTH_EMAIL_PURPOSES.PASSWORD_RESET}&userId=${userId}&page=2&limit=5`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Auth email outbox events retrieved successfully');
    expect(authEmailOutboxAdminService.listEvents).toHaveBeenCalledWith({
      status: AUTH_EMAIL_OUTBOX_STATUSES.FAILED,
      purpose: AUTH_EMAIL_PURPOSES.PASSWORD_RESET,
      userId,
      page: 2,
      limit: 5
    });
  });

  it('blocks non-admin users from auth email outbox operations', async () => {
    mockAuthState.roles = ['BUYER'];

    const response = await request(app).get('/api/v1/admin/dashboard/operations/auth-email-outbox/metrics');

    expect(response.status).toBe(403);
    expect(authEmailOutboxAdminService.getMetrics).not.toHaveBeenCalled();
  });

  it('retrieves aggregate storage diagnostics for admin users', async () => {
    storageDiagnosticsService.getDiagnostics.mockResolvedValue({
      status: 'HEALTHY',
      provider: { name: 'local', status: 'ok', reason: null },
      totals: {
        storedObjects: 2,
        missingReferences: 0,
        eligibleOrphanObjects: 0
      },
      namespaces: {},
      alerts: []
    });

    const response = await request(app).get('/api/v1/admin/dashboard/operations/storage');

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Storage diagnostics retrieved successfully');
    expect(response.body.data.status).toBe('HEALTHY');
    expect(storageDiagnosticsService.getDiagnostics).toHaveBeenCalledTimes(1);
  });

  it('blocks non-admin users from storage diagnostics', async () => {
    mockAuthState.roles = ['BUYER'];

    const response = await request(app).get('/api/v1/admin/dashboard/operations/storage');

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('Akun Anda tidak memiliki akses untuk tindakan ini.');
    expect(storageDiagnosticsService.getDiagnostics).not.toHaveBeenCalled();
  });

  it('lists filtered persistent storage cleanup runs', async () => {
    storageCleanupService.listRuns.mockResolvedValue({
      items: [],
      meta: { page: 2, limit: 5, total: 0, totalPages: 0 }
    });

    const response = await request(app).get(
      '/api/v1/admin/dashboard/operations/storage/cleanup-runs?namespace=LISTINGS&mode=DELETE&trigger=ADMIN&status=SUCCEEDED&page=2&limit=5'
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Storage cleanup runs retrieved successfully');
    expect(storageCleanupService.listRuns).toHaveBeenCalledWith({
      namespace: 'LISTINGS',
      mode: 'DELETE',
      trigger: 'ADMIN',
      status: 'SUCCEEDED',
      page: 2,
      limit: 5
    });
  });

  it('runs an admin storage cleanup preview without an idempotency key', async () => {
    storageCleanupService.dryRun.mockResolvedValue({
      id: '22222222-2222-4222-8222-222222222222',
      namespace: 'LISTINGS',
      mode: 'DRY_RUN',
      status: 'SUCCEEDED'
    });

    const response = await request(app)
      .post('/api/v1/admin/dashboard/operations/storage/cleanup/dry-run')
      .send({ namespace: 'LISTINGS', minimumAgeHours: 48, batchSize: 25 });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Storage cleanup dry run completed successfully');
    expect(storageCleanupService.dryRun).toHaveBeenCalledWith(
      expect.objectContaining({ userId: mockAuthState.userId, roles: ['ADMIN'] }),
      { namespace: 'LISTINGS', minimumAgeHours: 48, batchSize: 25 }
    );
  });

  it('requires and reports idempotency for destructive storage cleanup', async () => {
    const missingKeyResponse = await request(app)
      .post('/api/v1/admin/dashboard/operations/storage/cleanup')
      .send({ namespace: 'VERIFICATIONS' });

    expect(missingKeyResponse.status).toBe(400);
    expect(missingKeyResponse.body.message).toBe(
      'Permintaan belum lengkap. Muat ulang halaman lalu coba lagi.'
    );
    expect(storageCleanupService.cleanup).not.toHaveBeenCalled();

    storageCleanupService.cleanup.mockResolvedValue({
      replayed: false,
      data: {
        id: '33333333-3333-4333-8333-333333333333',
        namespace: 'VERIFICATIONS',
        mode: 'DELETE',
        status: 'SUCCEEDED'
      }
    });
    const response = await request(app)
      .post('/api/v1/admin/dashboard/operations/storage/cleanup')
      .set('Idempotency-Key', '44444444-4444-4444-8444-444444444444')
      .send({ namespace: 'VERIFICATIONS', minimumAgeHours: 72, batchSize: 10 });

    expect(response.status).toBe(201);
    expect(response.headers['idempotency-replayed']).toBe('false');
    expect(storageCleanupService.cleanup).toHaveBeenCalledWith(
      expect.objectContaining({ userId: mockAuthState.userId }),
      { namespace: 'VERIFICATIONS', minimumAgeHours: 72, batchSize: 10 },
      '44444444-4444-4444-8444-444444444444'
    );
  });

  it('rejects unsafe storage cleanup limits before service execution', async () => {
    const response = await request(app)
      .post('/api/v1/admin/dashboard/operations/storage/cleanup/dry-run')
      .send({ namespace: 'LISTINGS', minimumAgeHours: 23, batchSize: 501 });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(storageCleanupService.dryRun).not.toHaveBeenCalled();
  });

  it('blocks non-admin users from all storage cleanup operations', async () => {
    mockAuthState.roles = ['BUYER'];

    const response = await request(app)
      .post('/api/v1/admin/dashboard/operations/storage/cleanup/dry-run')
      .send({ namespace: 'LISTINGS' });

    expect(response.status).toBe(403);
    expect(storageCleanupService.dryRun).not.toHaveBeenCalled();
  });

  it('rejects unsupported auth email outbox filters', async () => {
    const response = await request(app).get(
      '/api/v1/admin/dashboard/operations/auth-email-outbox/events?purpose=UNKNOWN'
    );

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(authEmailOutboxAdminService.listEvents).not.toHaveBeenCalled();
  });

  it('retrieves marketplace report for admin users', async () => {
    adminDashboardService.getMarketplaceReport.mockResolvedValue({
      users: {
        newUsers: 3
      },
      directRental: {
        ordersCreated: 2
      },
      auction: {
        auctionsCreated: 4
      }
    });

    const response = await request(app).get(
      '/api/v1/admin/dashboard/reports/marketplace?from=2026-07-01T00:00:00.000Z&to=2026-07-13T00:00:00.000Z'
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Admin marketplace report retrieved successfully');
    expect(adminDashboardService.getMarketplaceReport).toHaveBeenCalledWith({
      from: new Date('2026-07-01T00:00:00.000Z'),
      to: new Date('2026-07-13T00:00:00.000Z')
    });
  });

  it('retrieves timeseries report for admin users', async () => {
    adminDashboardService.getTimeseriesReport.mockResolvedValue({
      granularity: 'week',
      points: [
        {
          date: '2026-06-29'
        }
      ]
    });

    const response = await request(app).get(
      '/api/v1/admin/dashboard/reports/timeseries?from=2026-07-01T00:00:00.000Z&to=2026-07-13T00:00:00.000Z&granularity=week'
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Admin timeseries report retrieved successfully');
    expect(adminDashboardService.getTimeseriesReport).toHaveBeenCalledWith({
      from: new Date('2026-07-01T00:00:00.000Z'),
      to: new Date('2026-07-13T00:00:00.000Z'),
      granularity: 'week'
    });
  });

  it('defaults timeseries granularity to day', async () => {
    adminDashboardService.getTimeseriesReport.mockResolvedValue({
      granularity: 'day',
      points: []
    });

    const response = await request(app).get('/api/v1/admin/dashboard/reports/timeseries');

    expect(response.status).toBe(200);
    expect(adminDashboardService.getTimeseriesReport).toHaveBeenCalledWith({
      granularity: 'day'
    });
  });

  it('rejects unsupported timeseries granularity', async () => {
    const response = await request(app).get('/api/v1/admin/dashboard/reports/timeseries?granularity=quarter');

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(adminDashboardService.getTimeseriesReport).not.toHaveBeenCalled();
  });

  it('retrieves filtered finance transactions report for admin users', async () => {
    adminDashboardService.getFinanceTransactionsReport.mockResolvedValue({
      summary: {
        totalTransactions: 1
      },
      items: []
    });

    const response = await request(app).get(
      '/api/v1/admin/dashboard/reports/finance-transactions?from=2026-07-01T00:00:00.000Z&to=2026-07-13T00:00:00.000Z&userId=22222222-2222-4222-8222-222222222222&type=PAYMENT&status=SUCCEEDED&targetType=RENTAL_ORDER&page=2&limit=5'
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Admin finance transactions report retrieved successfully');
    expect(adminDashboardService.getFinanceTransactionsReport).toHaveBeenCalledWith({
      from: new Date('2026-07-01T00:00:00.000Z'),
      to: new Date('2026-07-13T00:00:00.000Z'),
      userId: '22222222-2222-4222-8222-222222222222',
      type: 'PAYMENT',
      status: 'SUCCEEDED',
      targetType: 'RENTAL_ORDER',
      page: 2,
      limit: 5
    });
  });

  it('retrieves a filtered payment report for admin users', async () => {
    adminDashboardService.getPaymentReport.mockResolvedValue({
      summary: {
        totalPayments: 1
      },
      items: []
    });

    const response = await request(app).get(
      '/api/v1/admin/dashboard/reports/payments?from=2026-07-01T00:00:00.000Z&to=2026-07-13T00:00:00.000Z&payerId=22222222-2222-4222-8222-222222222222&markedPaidById=33333333-3333-4333-8333-333333333333&status=SUCCEEDED&targetType=AUCTION_ORDER&simulationMode=MARK_AS_PAID&page=2&limit=5'
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Admin payment report retrieved successfully');
    expect(adminDashboardService.getPaymentReport).toHaveBeenCalledWith({
      from: new Date('2026-07-01T00:00:00.000Z'),
      to: new Date('2026-07-13T00:00:00.000Z'),
      payerId: '22222222-2222-4222-8222-222222222222',
      markedPaidById: '33333333-3333-4333-8333-333333333333',
      status: 'SUCCEEDED',
      targetType: 'AUCTION_ORDER',
      simulationMode: 'MARK_AS_PAID',
      page: 2,
      limit: 5
    });
  });

  it('rejects a marked-paid admin filter for wallet payments', async () => {
    const response = await request(app).get(
      '/api/v1/admin/dashboard/reports/payments?markedPaidById=33333333-3333-4333-8333-333333333333&simulationMode=WALLET'
    );

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(adminDashboardService.getPaymentReport).not.toHaveBeenCalled();
  });

  it('blocks non-admin users from dashboard summary', async () => {
    mockAuthState.roles = ['BUYER'];

    const response = await request(app).get('/api/v1/admin/dashboard/summary');

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('Akun Anda tidak memiliki akses untuk tindakan ini.');
    expect(adminDashboardService.getSummary).not.toHaveBeenCalled();
  });

  it('rejects invalid date range', async () => {
    const response = await request(app).get(
      '/api/v1/admin/dashboard/summary?from=2026-07-13T00:00:00.000Z&to=2026-07-01T00:00:00.000Z'
    );

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(adminDashboardService.getSummary).not.toHaveBeenCalled();
  });

  it('rejects payment target filters for non-payment wallet transactions', async () => {
    const response = await request(app).get(
      '/api/v1/admin/dashboard/reports/finance-transactions?type=TOP_UP&targetType=RENTAL_ORDER'
    );

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(adminDashboardService.getFinanceTransactionsReport).not.toHaveBeenCalled();
  });
});
