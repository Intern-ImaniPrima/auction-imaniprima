const mockAuthState = {
  userId: '11111111-1111-4111-8111-111111111111',
  roles: ['BUYER']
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
      roles: mockAuthState.roles,
      verificationStatus: 'VERIFIED'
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

jest.mock('../notification.service', () => ({
  list: jest.fn(),
  listMine: jest.fn(),
  markAllRead: jest.fn(),
  markRead: jest.fn()
}));

jest.mock('../notification-outbox-admin.service', () => ({
  getMetrics: jest.fn(),
  listEvents: jest.fn(),
  retryFailedEvent: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const {
  NOTIFICATION_OUTBOX_STATUSES,
  NOTIFICATION_READ_FILTERS,
  NOTIFICATION_TYPES
} = require('../../../constants/notifications');
const notificationOutboxAdminService = require('../notification-outbox-admin.service');
const notificationService = require('../notification.service');

const notificationId = '22222222-2222-4222-8222-222222222222';
const outboxEventId = '44444444-4444-4444-8444-444444444444';

function createNotification(overrides = {}) {
  return {
    id: notificationId,
    userId: mockAuthState.userId,
    type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
    title: 'Payment berhasil',
    message: 'Pembayaran simulasi berhasil.',
    referenceType: 'AUCTION_ORDER',
    referenceId: '33333333-3333-4333-8333-333333333333',
    readAt: null,
    createdAt: '2026-07-01T00:00:00.000Z',
    ...overrides
  };
}

describe('Notification routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.userId = '11111111-1111-4111-8111-111111111111';
    mockAuthState.roles = ['BUYER'];
  });

  it('lists current user notifications with parsed filters', async () => {
    notificationService.listMine.mockResolvedValue({
      items: [createNotification()],
      meta: {
        page: 2,
        limit: 5,
        total: 1,
        totalPages: 1
      }
    });

    const response = await request(app).get(
      `/api/v1/notifications/me?type=${NOTIFICATION_TYPES.PAYMENT_SUCCEEDED}&read=${NOTIFICATION_READ_FILTERS.UNREAD}&page=2&limit=5`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('My notifications retrieved successfully');
    expect(notificationService.listMine).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
        read: NOTIFICATION_READ_FILTERS.UNREAD,
        page: 2,
        limit: 5
      }
    );
  });

  it('lists all notifications for admin users', async () => {
    mockAuthState.roles = ['ADMIN'];
    notificationService.list.mockResolvedValue({
      items: [createNotification()],
      meta: {
        page: 1,
        limit: 10,
        total: 1,
        totalPages: 1
      }
    });

    const response = await request(app).get(
      `/api/v1/notifications?type=${NOTIFICATION_TYPES.PAYMENT_SUCCEEDED}&read=${NOTIFICATION_READ_FILTERS.ALL}&limit=10`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Notifications retrieved successfully');
    expect(notificationService.list).toHaveBeenCalledWith({
      type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
      read: NOTIFICATION_READ_FILTERS.ALL,
      page: 1,
      limit: 10
    });
  });

  it('blocks non-admin users from listing all notifications', async () => {
    const response = await request(app).get('/api/v1/notifications');

    expect(response.status).toBe(403);
    expect(notificationService.list).not.toHaveBeenCalled();
  });

  it('returns notification outbox metrics for admin users', async () => {
    mockAuthState.roles = ['ADMIN'];
    notificationOutboxAdminService.getMetrics.mockResolvedValue({
      total: 14,
      byStatus: {
        PENDING: 2,
        PROCESSING: 1,
        PUBLISHED: 10,
        FAILED: 1
      },
      duePending: 1,
      oldestPendingAt: '2026-07-01T00:00:00.000Z',
      oldestProcessingLockedAt: null,
      oldestFailedAt: '2026-07-01T01:00:00.000Z',
      generatedAt: '2026-07-01T02:00:00.000Z'
    });

    const response = await request(app).get('/api/v1/notifications/outbox/metrics');

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Notification outbox metrics retrieved successfully');
    expect(response.body.data.byStatus.FAILED).toBe(1);
    expect(notificationOutboxAdminService.getMetrics).toHaveBeenCalledTimes(1);
  });

  it('blocks non-admin users from viewing notification outbox metrics', async () => {
    const response = await request(app).get('/api/v1/notifications/outbox/metrics');

    expect(response.status).toBe(403);
    expect(notificationOutboxAdminService.getMetrics).not.toHaveBeenCalled();
  });

  it('lists filtered notification outbox events for admin users', async () => {
    mockAuthState.roles = ['ADMIN'];
    notificationOutboxAdminService.listEvents.mockResolvedValue({
      items: [],
      meta: {
        page: 2,
        limit: 5,
        total: 0,
        totalPages: 0
      }
    });

    const response = await request(app).get(
      `/api/v1/notifications/outbox/events?status=${NOTIFICATION_OUTBOX_STATUSES.FAILED}&page=2&limit=5`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Notification outbox events retrieved successfully');
    expect(notificationOutboxAdminService.listEvents).toHaveBeenCalledWith({
      status: NOTIFICATION_OUTBOX_STATUSES.FAILED,
      page: 2,
      limit: 5
    });
  });

  it('queues a failed notification outbox event for retry as admin', async () => {
    mockAuthState.roles = ['ADMIN'];
    notificationOutboxAdminService.retryFailedEvent.mockResolvedValue({
      id: outboxEventId,
      status: NOTIFICATION_OUTBOX_STATUSES.PENDING,
      attempts: 0
    });

    const response = await request(app).post(`/api/v1/notifications/outbox/events/${outboxEventId}/retry`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Notification outbox event queued for retry successfully');
    expect(notificationOutboxAdminService.retryFailedEvent).toHaveBeenCalledWith(outboxEventId, {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });

  it('rejects an invalid notification outbox event id', async () => {
    mockAuthState.roles = ['ADMIN'];

    const response = await request(app).post('/api/v1/notifications/outbox/events/not-a-uuid/retry');

    expect(response.status).toBe(400);
    expect(notificationOutboxAdminService.retryFailedEvent).not.toHaveBeenCalled();
  });

  it('marks a notification as read', async () => {
    notificationService.markRead.mockResolvedValue(
      createNotification({
        readAt: '2026-07-01T01:00:00.000Z'
      })
    );

    const response = await request(app).patch(`/api/v1/notifications/${notificationId}/read`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Notification marked as read successfully');
    expect(notificationService.markRead).toHaveBeenCalledWith(notificationId, {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });

  it('marks all current user notifications as read', async () => {
    notificationService.markAllRead.mockResolvedValue({
      updatedCount: 3
    });

    const response = await request(app).patch('/api/v1/notifications/read-all');

    expect(response.status).toBe(200);
    expect(response.body.data.updatedCount).toBe(3);
    expect(notificationService.markAllRead).toHaveBeenCalledWith({
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });
});
