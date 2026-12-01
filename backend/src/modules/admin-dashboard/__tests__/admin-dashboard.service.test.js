jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  user: {
    count: jest.fn(),
    findMany: jest.fn(),
    groupBy: jest.fn()
  },
  role: {
    findMany: jest.fn()
  },
  verificationRequest: {
    count: jest.fn(),
    groupBy: jest.fn()
  },
  asset: {
    count: jest.fn(),
    groupBy: jest.fn()
  },
  assetAvailability: {
    count: jest.fn()
  },
  category: {
    groupBy: jest.fn()
  },
  auction: {
    count: jest.fn(),
    findMany: jest.fn(),
    groupBy: jest.fn()
  },
  serviceRequest: {
    count: jest.fn(),
    groupBy: jest.fn()
  },
  order: {
    count: jest.fn(),
    findMany: jest.fn(),
    groupBy: jest.fn()
  },
  rentalOrder: {
    count: jest.fn(),
    findMany: jest.fn(),
    groupBy: jest.fn()
  },
  payment: {
    aggregate: jest.fn(),
    count: jest.fn(),
    findMany: jest.fn(),
    groupBy: jest.fn()
  },
  wallet: {
    aggregate: jest.fn()
  },
  walletTransaction: {
    aggregate: jest.fn(),
    findMany: jest.fn(),
    groupBy: jest.fn()
  },
  auditLog: {
    findMany: jest.fn()
  },
  bid: {
    count: jest.fn(),
    findMany: jest.fn()
  }
}));

jest.mock('../../notifications/notification-outbox-admin.service', () => ({
  getMetrics: jest.fn()
}));

jest.mock('../../auth/auth-email-outbox-admin.service', () => ({
  getMetrics: jest.fn()
}));

const prisma = require('../../../config/prisma');
const authEmailOutboxAdminService = require('../../auth/auth-email-outbox-admin.service');
const notificationOutboxAdminService = require('../../notifications/notification-outbox-admin.service');
const adminDashboardService = require('../admin-dashboard.service');

function createAuditLog(overrides = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    actorId: null,
    actorRole: 'SYSTEM',
    action: 'AUCTION_AUTO_CLOSE',
    entityType: 'AUCTION',
    entityId: '22222222-2222-4222-8222-222222222222',
    statusCode: 200,
    ipAddress: null,
    userAgent: null,
    metadata: {
      scheduler: 'auction-auto-close'
    },
    createdAt: new Date('2026-07-13T01:00:00.000Z'),
    actor: null,
    ...overrides
  };
}

describe('Admin dashboard service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    authEmailOutboxAdminService.getMetrics.mockResolvedValue({
      total: 8,
      byStatus: {
        PENDING: 1,
        PROCESSING: 0,
        SENT: 7,
        FAILED: 0
      },
      byPurpose: {
        EMAIL_VERIFICATION: 5,
        PASSWORD_RESET: 3
      },
      duePending: 1,
      expiredPending: 0,
      oldestPendingAt: new Date('2026-07-13T00:45:00.000Z'),
      oldestProcessingLockedAt: null,
      oldestFailedAt: null,
      lastSentAt: new Date('2026-07-13T00:50:00.000Z'),
      generatedAt: new Date('2026-07-13T01:00:00.000Z')
    });
    notificationOutboxAdminService.getMetrics.mockResolvedValue({
      total: 12,
      byStatus: {
        PENDING: 2,
        PROCESSING: 0,
        PUBLISHED: 10,
        FAILED: 0
      },
      duePending: 2,
      oldestPendingAt: new Date('2026-07-13T00:30:00.000Z'),
      oldestProcessingLockedAt: null,
      oldestFailedAt: null,
      generatedAt: new Date('2026-07-13T01:00:00.000Z')
    });
    prisma.$transaction.mockResolvedValue([
      6,
      [
        {
          status: 'ACTIVE',
          _count: {
            _all: 5
          }
        }
      ],
      [
        {
          verificationStatus: 'VERIFIED',
          _count: {
            _all: 4
          }
        }
      ],
      [
        {
          name: 'ADMIN',
          _count: {
            users: 2
          }
        },
        {
          name: 'BUYER',
          _count: {
            users: 2
          }
        }
      ],
      [
        {
          status: 'PENDING',
          _count: {
            _all: 1
          }
        }
      ],
      1,
      [
        {
          status: 'ACTIVE',
          _count: {
            _all: 3
          }
        }
      ],
      2,
      [
        {
          status: 'ACTIVE',
          _count: {
            _all: 3
          }
        }
      ],
      [
        {
          status: 'OPEN',
          _count: {
            _all: 1
          }
        }
      ],
      [
        {
          auctionType: 'REVERSE',
          _count: {
            _all: 1
          }
        }
      ],
      1,
      [
        {
          status: 'OPEN',
          _count: {
            _all: 2
          }
        }
      ],
      2,
      [
        {
          status: 'PENDING_PAYMENT',
          _count: {
            _all: 1
          }
        }
      ],
      1,
      [
        {
          status: 'PENDING_PAYMENT',
          _count: {
            _all: 1
          }
        }
      ],
      1,
      [
        {
          status: 'SUCCEEDED',
          _count: {
            _all: 2
          }
        }
      ],
      {
        _count: {
          _all: 2
        },
        _sum: {
          amount: 1400000
        }
      },
      [
        {
          simulationMode: 'WALLET',
          _count: {
            _all: 1
          },
          _sum: {
            amount: 950000
          }
        },
        {
          simulationMode: 'MARK_AS_PAID',
          _count: {
            _all: 1
          },
          _sum: {
            amount: 450000
          }
        }
      ],
      {
        _count: {
          _all: 2
        },
        _sum: {
          balance: 2750000
        }
      },
      {
        _count: {
          _all: 2
        },
        _sum: {
          amount: 2750000
        }
      },
      {
        _count: {
          _all: 1
        },
        _sum: {
          amount: 950000
        }
      },
      [createAuditLog()]
    ]);
  });

  it('returns admin dashboard summary metrics', async () => {
    const result = await adminDashboardService.getSummary({
      from: new Date('2026-07-01T00:00:00.000Z'),
      to: new Date('2026-07-13T00:00:00.000Z')
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.payment.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'SUCCEEDED',
          createdAt: {
            gte: new Date('2026-07-01T00:00:00.000Z'),
            lte: new Date('2026-07-13T00:00:00.000Z')
          }
        })
      })
    );
    expect(result.users.total).toBe(6);
    expect(result.users.byRole.ADMIN).toBe(2);
    expect(result.verificationRequests.byStatus.PENDING).toBe(1);
    expect(result.finance.succeededPayments.amount).toBe(1400000);
    expect(result.finance.succeededPaymentsBySimulationMode).toEqual({
      WALLET: {
        count: 1,
        amount: 950000
      },
      MARK_AS_PAID: {
        count: 1,
        amount: 450000
      }
    });
    expect(result.finance.wallets.totalBalance).toBe(2750000);
    expect(prisma.asset.count).toHaveBeenCalledWith({
      where: {
        status: 'PENDING_APPROVAL'
      }
    });
    expect(result.actionQueue.pendingAssetApprovals).toBe(2);
    expect(result.actionQueue.total).toBe(8);
    expect(result.operations.authEmailOutbox).toEqual({
      status: 'HEALTHY',
      total: 8,
      byStatus: {
        PENDING: 1,
        PROCESSING: 0,
        SENT: 7,
        FAILED: 0
      },
      byPurpose: {
        EMAIL_VERIFICATION: 5,
        PASSWORD_RESET: 3
      },
      duePending: 1,
      expiredPending: 0,
      oldestPendingAt: new Date('2026-07-13T00:45:00.000Z'),
      oldestProcessingLockedAt: null,
      oldestFailedAt: null,
      lastSentAt: new Date('2026-07-13T00:50:00.000Z'),
      generatedAt: new Date('2026-07-13T01:00:00.000Z'),
      failedEventRecovery: 'REQUEST_FRESH_LINK',
      thresholds: {
        duePendingWarning: 25,
        expiredPendingWarning: 1,
        failedCritical: 1
      },
      alerts: []
    });
    expect(result.operations.notificationOutbox).toEqual({
      status: 'HEALTHY',
      total: 12,
      byStatus: {
        PENDING: 2,
        PROCESSING: 0,
        PUBLISHED: 10,
        FAILED: 0
      },
      duePending: 2,
      oldestPendingAt: new Date('2026-07-13T00:30:00.000Z'),
      oldestProcessingLockedAt: null,
      oldestFailedAt: null,
      generatedAt: new Date('2026-07-13T01:00:00.000Z'),
      thresholds: {
        duePendingWarning: 100,
        failedCritical: 1
      },
      alerts: []
    });
    expect(authEmailOutboxAdminService.getMetrics).toHaveBeenCalledWith(expect.any(Date));
    expect(notificationOutboxAdminService.getMetrics).toHaveBeenCalledWith(expect.any(Date));
    expect(result.recentActivity[0].action).toBe('AUCTION_AUTO_CLOSE');
  });

  it('warns when the due notification outbox backlog reaches its threshold', async () => {
    notificationOutboxAdminService.getMetrics.mockResolvedValue({
      total: 110,
      byStatus: {
        PENDING: 100,
        PROCESSING: 0,
        PUBLISHED: 10,
        FAILED: 0
      },
      duePending: 100,
      oldestPendingAt: new Date('2026-07-13T00:00:00.000Z'),
      oldestProcessingLockedAt: null,
      oldestFailedAt: null,
      generatedAt: new Date('2026-07-13T01:00:00.000Z')
    });

    const result = await adminDashboardService.getSummary();

    expect(result.operations.notificationOutbox.status).toBe('WARNING');
    expect(result.operations.notificationOutbox.alerts).toEqual([
      {
        code: 'NOTIFICATION_OUTBOX_PENDING_BACKLOG',
        severity: 'WARNING',
        message: 'Notification outbox pending backlog reached the warning threshold',
        count: 100,
        threshold: 100
      }
    ]);
  });

  it('reports critical status when failed notification outbox events require retry', async () => {
    notificationOutboxAdminService.getMetrics.mockResolvedValue({
      total: 2,
      byStatus: {
        PENDING: 1,
        PROCESSING: 0,
        PUBLISHED: 0,
        FAILED: 1
      },
      duePending: 1,
      oldestPendingAt: new Date('2026-07-13T00:30:00.000Z'),
      oldestProcessingLockedAt: null,
      oldestFailedAt: new Date('2026-07-13T00:00:00.000Z'),
      generatedAt: new Date('2026-07-13T01:00:00.000Z')
    });

    const result = await adminDashboardService.getSummary();

    expect(result.operations.notificationOutbox.status).toBe('CRITICAL');
    expect(result.operations.notificationOutbox.alerts).toEqual([
      {
        code: 'NOTIFICATION_OUTBOX_FAILED_EVENTS',
        severity: 'CRITICAL',
        message: 'Notification outbox has failed events that require admin retry',
        count: 1,
        threshold: 1
      }
    ]);
  });

  it('warns when auth emails expire or the deliverable backlog reaches its threshold', async () => {
    authEmailOutboxAdminService.getMetrics.mockResolvedValue({
      total: 32,
      byStatus: {
        PENDING: 26,
        PROCESSING: 0,
        SENT: 6,
        FAILED: 0
      },
      byPurpose: {
        EMAIL_VERIFICATION: 20,
        PASSWORD_RESET: 12
      },
      duePending: 25,
      expiredPending: 1,
      oldestPendingAt: new Date('2026-07-13T00:00:00.000Z'),
      oldestProcessingLockedAt: null,
      oldestFailedAt: null,
      lastSentAt: new Date('2026-07-13T00:30:00.000Z'),
      generatedAt: new Date('2026-07-13T01:00:00.000Z')
    });

    const result = await adminDashboardService.getSummary();

    expect(result.operations.authEmailOutbox.status).toBe('WARNING');
    expect(result.operations.authEmailOutbox.alerts).toEqual([
      {
        code: 'AUTH_EMAIL_OUTBOX_EXPIRED_EVENTS',
        severity: 'WARNING',
        message: 'Auth email outbox contains links that expired before delivery',
        count: 1,
        threshold: 1
      },
      {
        code: 'AUTH_EMAIL_OUTBOX_PENDING_BACKLOG',
        severity: 'WARNING',
        message: 'Auth email outbox deliverable backlog reached the warning threshold',
        count: 25,
        threshold: 25
      }
    ]);
  });

  it('reports critical auth email delivery failures without offering token replay', async () => {
    authEmailOutboxAdminService.getMetrics.mockResolvedValue({
      total: 1,
      byStatus: {
        PENDING: 0,
        PROCESSING: 0,
        SENT: 0,
        FAILED: 1
      },
      byPurpose: {
        EMAIL_VERIFICATION: 0,
        PASSWORD_RESET: 1
      },
      duePending: 0,
      expiredPending: 0,
      oldestPendingAt: null,
      oldestProcessingLockedAt: null,
      oldestFailedAt: new Date('2026-07-13T00:00:00.000Z'),
      lastSentAt: null,
      generatedAt: new Date('2026-07-13T01:00:00.000Z')
    });

    const result = await adminDashboardService.getSummary();

    expect(result.operations.authEmailOutbox.status).toBe('CRITICAL');
    expect(result.operations.authEmailOutbox.failedEventRecovery).toBe('REQUEST_FRESH_LINK');
    expect(result.operations.authEmailOutbox.alerts).toEqual([
      {
        code: 'AUTH_EMAIL_OUTBOX_FAILED_EVENTS',
        severity: 'CRITICAL',
        message: 'Auth email outbox has failed deliveries; users must request fresh links',
        count: 1,
        threshold: 1
      }
    ]);
  });

  it('returns marketplace report metrics and conversion rates', async () => {
    prisma.$transaction.mockResolvedValueOnce([
      5,
      8,
      12,
      6,
      4,
      10,
      9,
      5,
      4,
      3,
      2,
      4,
      3,
      {
        _count: {
          _all: 3
        },
        _sum: {
          amount: 1500000
        }
      },
      6,
      4,
      2,
      3,
      5,
      12,
      4,
      2,
      {
        _count: {
          _all: 2
        },
        _sum: {
          amount: 2500000
        }
      },
      [
        {
          simulationMode: 'WALLET',
          _count: {
            _all: 4
          },
          _sum: {
            amount: 3000000
          }
        },
        {
          simulationMode: 'MARK_AS_PAID',
          _count: {
            _all: 1
          },
          _sum: {
            amount: 1000000
          }
        }
      ],
      {
        _count: {
          _all: 7
        },
        _sum: {
          amount: 5000000
        }
      },
      1
    ]);

    const result = await adminDashboardService.getMarketplaceReport({
      from: new Date('2026-07-01T00:00:00.000Z'),
      to: new Date('2026-07-13T00:00:00.000Z')
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.auction.count).toHaveBeenCalledWith({
      where: {
        auctionType: 'FORWARD',
        createdAt: {
          gte: new Date('2026-07-01T00:00:00.000Z'),
          lte: new Date('2026-07-13T00:00:00.000Z')
        }
      }
    });
    expect(prisma.payment.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          targetType: 'RENTAL_ORDER',
          status: 'SUCCEEDED'
        })
      })
    );
    expect(result.users).toEqual({
      newUsers: 5,
      verifiedUsers: 8,
      buyerUsers: 12,
      vendorUsers: 6
    });
    expect(result.supply.reservationRate).toBe(44.44);
    expect(result.directRental).toEqual({
      ordersCreated: 4,
      paidOrders: 3,
      grossPaymentAmount: 1500000,
      paymentCount: 3,
      paymentConversionRate: 75
    });
    expect(result.auction).toEqual({
      auctionsCreated: 6,
      forwardCreated: 4,
      reverseCreated: 2,
      openAuctions: 3,
      closedAuctions: 5,
      bidsSubmitted: 12,
      ordersCreated: 4,
      paidOrders: 2,
      grossPaymentAmount: 2500000,
      paymentCount: 2,
      orderConversionRate: 66.67,
      paymentConversionRate: 50
    });
    expect(result.finance).toEqual({
      succeededPaymentsBySimulationMode: {
        WALLET: {
          count: 4,
          amount: 3000000
        },
        MARK_AS_PAID: {
          count: 1,
          amount: 1000000
        }
      },
      topUps: {
        count: 7,
        amount: 5000000
      },
      failedPayments: 1
    });
  });

  it('returns daily timeseries report with zero-filled dates', async () => {
    prisma.$transaction.mockResolvedValueOnce([
      [
        {
          createdAt: new Date('2026-07-01T02:00:00.000Z')
        },
        {
          createdAt: new Date('2026-07-03T02:00:00.000Z')
        }
      ],
      [
        {
          createdAt: new Date('2026-07-01T03:00:00.000Z')
        }
      ],
      [
        {
          createdAt: new Date('2026-07-02T03:00:00.000Z')
        }
      ],
      [
        {
          createdAt: new Date('2026-07-02T04:00:00.000Z')
        },
        {
          createdAt: new Date('2026-07-02T05:00:00.000Z')
        }
      ],
      [
        {
          createdAt: new Date('2026-07-02T06:00:00.000Z')
        }
      ],
      [
        {
          amount: 100000,
          createdAt: new Date('2026-07-01T07:00:00.000Z'),
          simulationMode: 'WALLET',
          status: 'SUCCEEDED',
          targetType: 'RENTAL_ORDER'
        },
        {
          amount: 250000,
          createdAt: new Date('2026-07-02T07:00:00.000Z'),
          simulationMode: 'MARK_AS_PAID',
          status: 'SUCCEEDED',
          targetType: 'AUCTION_ORDER'
        },
        {
          amount: 50000,
          createdAt: new Date('2026-07-03T07:00:00.000Z'),
          simulationMode: 'WALLET',
          status: 'FAILED',
          targetType: 'RENTAL_ORDER'
        }
      ],
      [
        {
          amount: 300000,
          createdAt: new Date('2026-07-03T08:00:00.000Z')
        }
      ]
    ]);

    const result = await adminDashboardService.getTimeseriesReport({
      from: new Date('2026-07-01T00:00:00.000Z'),
      to: new Date('2026-07-03T23:59:59.000Z')
    });

    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: {
        createdAt: {
          gte: new Date('2026-07-01T00:00:00.000Z'),
          lte: new Date('2026-07-03T23:59:59.000Z')
        }
      },
      select: {
        createdAt: true
      }
    });
    expect(prisma.payment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: {
            in: ['SUCCEEDED', 'FAILED']
          }
        })
      })
    );
    expect(result.granularity).toBe('day');
    expect(result.points).toEqual([
      {
        date: '2026-07-01',
        users: {
          newUsers: 1
        },
        directRental: {
          ordersCreated: 1,
          paidOrders: 1,
          grossPaymentAmount: 100000
        },
        auction: {
          auctionsCreated: 0,
          bidsSubmitted: 0,
          ordersCreated: 0,
          paidOrders: 0,
          grossPaymentAmount: 0
        },
        finance: {
          topUpCount: 0,
          topUpAmount: 0,
          failedPayments: 0,
          succeededPaymentsBySimulationMode: {
            WALLET: {
              count: 1,
              amount: 100000
            },
            MARK_AS_PAID: {
              count: 0,
              amount: 0
            }
          }
        }
      },
      {
        date: '2026-07-02',
        users: {
          newUsers: 0
        },
        directRental: {
          ordersCreated: 0,
          paidOrders: 0,
          grossPaymentAmount: 0
        },
        auction: {
          auctionsCreated: 1,
          bidsSubmitted: 2,
          ordersCreated: 1,
          paidOrders: 1,
          grossPaymentAmount: 250000
        },
        finance: {
          topUpCount: 0,
          topUpAmount: 0,
          failedPayments: 0,
          succeededPaymentsBySimulationMode: {
            WALLET: {
              count: 0,
              amount: 0
            },
            MARK_AS_PAID: {
              count: 1,
              amount: 250000
            }
          }
        }
      },
      {
        date: '2026-07-03',
        users: {
          newUsers: 1
        },
        directRental: {
          ordersCreated: 0,
          paidOrders: 0,
          grossPaymentAmount: 0
        },
        auction: {
          auctionsCreated: 0,
          bidsSubmitted: 0,
          ordersCreated: 0,
          paidOrders: 0,
          grossPaymentAmount: 0
        },
        finance: {
          topUpCount: 1,
          topUpAmount: 300000,
          failedPayments: 1,
          succeededPaymentsBySimulationMode: {
            WALLET: {
              count: 0,
              amount: 0
            },
            MARK_AS_PAID: {
              count: 0,
              amount: 0
            }
          }
        }
      }
    ]);
  });

  it('groups timeseries metrics into UTC weeks starting on Monday', async () => {
    prisma.$transaction.mockResolvedValueOnce([
      [
        {
          createdAt: new Date('2026-07-01T02:00:00.000Z')
        },
        {
          createdAt: new Date('2026-07-14T02:00:00.000Z')
        }
      ],
      [],
      [],
      [],
      [],
      [
        {
          amount: 125000,
          createdAt: new Date('2026-07-14T07:00:00.000Z'),
          simulationMode: 'WALLET',
          status: 'SUCCEEDED',
          targetType: 'RENTAL_ORDER'
        }
      ],
      [
        {
          amount: 500000,
          createdAt: new Date('2026-07-05T08:00:00.000Z')
        }
      ]
    ]);

    const result = await adminDashboardService.getTimeseriesReport({
      from: new Date('2026-07-01T00:00:00.000Z'),
      to: new Date('2026-07-14T23:59:59.000Z'),
      granularity: 'week'
    });

    expect(result.granularity).toBe('week');
    expect(result.points.map((point) => point.date)).toEqual(['2026-06-29', '2026-07-06', '2026-07-13']);
    expect(result.points[0].users.newUsers).toBe(1);
    expect(result.points[0].finance).toEqual({
      topUpCount: 1,
      topUpAmount: 500000,
      failedPayments: 0,
      succeededPaymentsBySimulationMode: {
        WALLET: {
          count: 0,
          amount: 0
        },
        MARK_AS_PAID: {
          count: 0,
          amount: 0
        }
      }
    });
    expect(result.points[1].users.newUsers).toBe(0);
    expect(result.points[1].directRental.ordersCreated).toBe(0);
    expect(result.points[2].users.newUsers).toBe(1);
    expect(result.points[2].directRental).toEqual({
      ordersCreated: 0,
      paidOrders: 1,
      grossPaymentAmount: 125000
    });
    expect(result.points[2].finance.succeededPaymentsBySimulationMode).toEqual({
      WALLET: {
        count: 1,
        amount: 125000
      },
      MARK_AS_PAID: {
        count: 0,
        amount: 0
      }
    });
  });

  it('groups timeseries metrics into calendar months with empty months retained', async () => {
    prisma.$transaction.mockResolvedValueOnce([
      [],
      [],
      [
        {
          createdAt: new Date('2026-02-28T20:00:00.000Z')
        },
        {
          createdAt: new Date('2026-03-01T01:00:00.000Z')
        }
      ],
      [],
      [],
      [],
      []
    ]);

    const result = await adminDashboardService.getTimeseriesReport({
      from: new Date('2026-01-15T00:00:00.000Z'),
      to: new Date('2026-04-02T23:59:59.000Z'),
      granularity: 'month'
    });

    expect(result.granularity).toBe('month');
    expect(result.points.map((point) => point.date)).toEqual([
      '2026-01-01',
      '2026-02-01',
      '2026-03-01',
      '2026-04-01'
    ]);
    expect(result.points.map((point) => point.auction.auctionsCreated)).toEqual([0, 1, 1, 0]);
  });

  it('returns filtered finance transactions with reconciliation details', async () => {
    prisma.$transaction.mockResolvedValueOnce([
      [
        {
          currency: 'IDR',
          type: 'PAYMENT',
          status: 'SUCCEEDED',
          _count: {
            _all: 2
          },
          _sum: {
            amount: 300000
          }
        },
        {
          currency: 'IDR',
          type: 'PAYMENT',
          status: 'FAILED',
          _count: {
            _all: 1
          },
          _sum: {
            amount: 50000
          }
        }
      ],
      [
        {
          id: '22222222-2222-4222-8222-222222222222',
          walletId: '33333333-3333-4333-8333-333333333333',
          userId: '44444444-4444-4444-8444-444444444444',
          paymentId: '55555555-5555-4555-8555-555555555555',
          type: 'PAYMENT',
          status: 'SUCCEEDED',
          amount: 150000,
          currency: 'IDR',
          balanceBefore: 500000,
          balanceAfter: 350000,
          description: 'Simulated rental payment',
          referenceType: 'RENTAL_ORDER',
          referenceId: '66666666-6666-4666-8666-666666666666',
          createdAt: new Date('2026-07-10T08:00:00.000Z'),
          user: {
            id: '44444444-4444-4444-8444-444444444444',
            name: 'Buyer Finance',
            email: 'buyer.finance@example.com',
            verificationStatus: 'VERIFIED'
          },
          payment: {
            id: '55555555-5555-4555-8555-555555555555',
            targetType: 'RENTAL_ORDER',
            simulationMode: 'WALLET',
            orderId: null,
            rentalOrderId: '66666666-6666-4666-8666-666666666666',
            amount: 150000,
            currency: 'IDR',
            status: 'SUCCEEDED',
            paidAt: new Date('2026-07-10T08:00:00.000Z'),
            failedReason: null
          }
        }
      ]
    ]);

    const result = await adminDashboardService.getFinanceTransactionsReport({
      from: new Date('2026-07-01T00:00:00.000Z'),
      to: new Date('2026-07-13T00:00:00.000Z'),
      userId: '44444444-4444-4444-8444-444444444444',
      type: 'PAYMENT',
      targetType: 'RENTAL_ORDER',
      page: 2,
      limit: 1
    });

    const expectedWhere = {
      createdAt: {
        gte: new Date('2026-07-01T00:00:00.000Z'),
        lte: new Date('2026-07-13T00:00:00.000Z')
      },
      userId: '44444444-4444-4444-8444-444444444444',
      type: 'PAYMENT',
      payment: {
        is: {
          targetType: 'RENTAL_ORDER'
        }
      }
    };

    expect(prisma.walletTransaction.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ['currency', 'type', 'status'],
        where: expectedWhere
      })
    );
    expect(prisma.walletTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expectedWhere,
        skip: 1,
        take: 1
      })
    );
    expect(result.summary).toEqual({
      totalTransactions: 3,
      byType: {
        PAYMENT: 3
      },
      byStatus: {
        SUCCEEDED: 2,
        FAILED: 1
      },
      currencies: [
        {
          currency: 'IDR',
          topUps: {
            count: 0,
            amount: 0
          },
          payments: {
            count: 2,
            amount: 300000
          },
          refunds: {
            count: 0,
            amount: 0
          },
          failedTransactions: {
            count: 1,
            amount: 50000
          },
          netWalletFlow: -300000
        }
      ]
    });
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        type: 'PAYMENT',
        direction: 'DEBIT',
        signedAmount: -150000,
        payment: expect.objectContaining({
          simulationMode: 'WALLET'
        }),
        reconciliation: {
          balanceDelta: -150000,
          expectedBalanceDelta: -150000,
          balanceConsistent: true,
          paymentLinked: true
        }
      })
    );
    expect(result.meta).toEqual({
      page: 2,
      limit: 1,
      total: 3,
      totalPages: 3
    });
  });

  it('returns a payment report covering wallet and mark-as-paid sources', async () => {
    const payerId = '77777777-7777-4777-8777-777777777777';
    const adminId = '88888888-8888-4888-8888-888888888888';

    prisma.$transaction.mockResolvedValueOnce([
      [
        {
          currency: 'IDR',
          status: 'SUCCEEDED',
          simulationMode: 'WALLET',
          targetType: 'RENTAL_ORDER',
          _count: {
            _all: 2
          },
          _sum: {
            amount: 300000
          }
        },
        {
          currency: 'IDR',
          status: 'SUCCEEDED',
          simulationMode: 'MARK_AS_PAID',
          targetType: 'AUCTION_ORDER',
          _count: {
            _all: 1
          },
          _sum: {
            amount: 500000
          }
        },
        {
          currency: 'IDR',
          status: 'FAILED',
          simulationMode: 'WALLET',
          targetType: 'RENTAL_ORDER',
          _count: {
            _all: 1
          },
          _sum: {
            amount: 100000
          }
        }
      ],
      [
        {
          id: '99999999-9999-4999-8999-999999999999',
          payerId,
          walletId: null,
          markedPaidById: adminId,
          targetType: 'AUCTION_ORDER',
          simulationMode: 'MARK_AS_PAID',
          orderId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          rentalOrderId: null,
          amount: 500000,
          currency: 'IDR',
          status: 'SUCCEEDED',
          paidAt: new Date('2026-07-10T08:00:00.000Z'),
          markedPaidNote: 'Pembayaran simulasi telah diperiksa',
          failedReason: null,
          createdAt: new Date('2026-07-10T08:00:00.000Z'),
          updatedAt: new Date('2026-07-10T08:00:00.000Z'),
          payer: {
            id: payerId,
            name: 'Buyer Report',
            email: 'buyer.report@example.com',
            verificationStatus: 'VERIFIED'
          },
          wallet: null,
          markedPaidBy: {
            id: adminId,
            name: 'Admin Report',
            email: 'admin.report@example.com',
            verificationStatus: 'VERIFIED'
          },
          order: {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            orderType: 'REVERSE_AUCTION',
            buyerId: payerId,
            vendorId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            amount: 500000,
            currency: 'IDR',
            status: 'CONFIRMED'
          },
          rentalOrder: null
        }
      ]
    ]);

    const result = await adminDashboardService.getPaymentReport({
      from: new Date('2026-07-01T00:00:00.000Z'),
      to: new Date('2026-07-13T00:00:00.000Z'),
      payerId,
      page: 2,
      limit: 1
    });

    const expectedWhere = {
      createdAt: {
        gte: new Date('2026-07-01T00:00:00.000Z'),
        lte: new Date('2026-07-13T00:00:00.000Z')
      },
      payerId
    };

    expect(prisma.payment.groupBy).toHaveBeenCalledWith({
      by: ['currency', 'status', 'simulationMode', 'targetType'],
      where: expectedWhere,
      _count: {
        _all: true
      },
      _sum: {
        amount: true
      }
    });
    expect(prisma.payment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expectedWhere,
        skip: 1,
        take: 1
      })
    );
    expect(result.summary).toEqual({
      totalPayments: 4,
      byStatus: {
        PENDING: {
          count: 0,
          amount: 0
        },
        SUCCEEDED: {
          count: 3,
          amount: 800000
        },
        FAILED: {
          count: 1,
          amount: 100000
        }
      },
      succeededBySimulationMode: {
        WALLET: {
          count: 2,
          amount: 300000
        },
        MARK_AS_PAID: {
          count: 1,
          amount: 500000
        }
      },
      succeededByTargetType: {
        AUCTION_ORDER: {
          count: 1,
          amount: 500000
        },
        RENTAL_ORDER: {
          count: 2,
          amount: 300000
        }
      },
      currencies: [
        {
          currency: 'IDR',
          byStatus: {
            PENDING: {
              count: 0,
              amount: 0
            },
            SUCCEEDED: {
              count: 3,
              amount: 800000
            },
            FAILED: {
              count: 1,
              amount: 100000
            }
          }
        }
      ]
    });
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        simulationMode: 'MARK_AS_PAID',
        walletId: null,
        markedPaidById: adminId,
        markedPaidNote: 'Pembayaran simulasi telah diperiksa',
        markedPaidBy: expect.objectContaining({
          id: adminId
        })
      })
    );
    expect(result.meta).toEqual({
      page: 2,
      limit: 1,
      total: 4,
      totalPages: 4
    });
  });

  it('applies payment source and marker filters to the payment report', async () => {
    const adminId = '88888888-8888-4888-8888-888888888888';
    prisma.$transaction.mockResolvedValueOnce([[], []]);

    await adminDashboardService.getPaymentReport({
      markedPaidById: adminId,
      status: 'SUCCEEDED',
      targetType: 'AUCTION_ORDER',
      simulationMode: 'MARK_AS_PAID'
    });

    expect(prisma.payment.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          markedPaidById: adminId,
          status: 'SUCCEEDED',
          targetType: 'AUCTION_ORDER',
          simulationMode: 'MARK_AS_PAID'
        })
      })
    );
  });

  it('defaults the dashboard period to the last 30 days', () => {
    const period = adminDashboardService.resolvePeriod({}, new Date('2026-07-31T00:00:00.000Z'));

    expect(period.from).toEqual(new Date('2026-07-01T00:00:00.000Z'));
    expect(period.to).toEqual(new Date('2026-07-31T00:00:00.000Z'));
  });

  it('derives a valid 30-day window when only to or only a future from is supplied', () => {
    const now = new Date('2026-12-01T00:00:00.000Z');
    const toOnly = adminDashboardService.resolvePeriod({ to: new Date('2026-02-01T00:00:00.000Z') }, now);
    expect(toOnly.from).toEqual(new Date('2026-01-02T00:00:00.000Z'));
    expect(toOnly.to).toEqual(new Date('2026-02-01T00:00:00.000Z'));

    const futureFrom = adminDashboardService.resolvePeriod(
      { from: new Date('2027-01-01T00:00:00.000Z') },
      now
    );
    expect(futureFrom.from).toEqual(new Date('2027-01-01T00:00:00.000Z'));
    expect(futureFrom.to).toEqual(new Date('2027-01-01T00:00:00.000Z'));
  });

  it('rejects unbounded timeseries ranges in validation and rounds timeseries totals', async () => {
    const { timeseriesReportQuerySchema } = require('../admin-dashboard.validation');
    expect(() =>
      timeseriesReportQuerySchema.parse({
        from: '0001-01-01',
        to: '9999-12-31',
        granularity: 'day'
      })
    ).toThrow();
    expect(() =>
      timeseriesReportQuerySchema.parse({
        from: '2025-01-01',
        to: '2027-06-01',
        granularity: 'day'
      })
    ).toThrow();

    prisma.$transaction.mockResolvedValueOnce([
      [],
      [],
      [],
      [],
      [],
      [
        {
          amount: 100.1,
          createdAt: new Date('2026-07-05T10:00:00.000Z'),
          simulationMode: 'WALLET',
          status: 'SUCCEEDED',
          targetType: 'RENTAL_ORDER'
        },
        {
          amount: 200.2,
          createdAt: new Date('2026-07-05T11:00:00.000Z'),
          simulationMode: 'WALLET',
          status: 'SUCCEEDED',
          targetType: 'RENTAL_ORDER'
        }
      ],
      [
        { amount: 0.1, createdAt: new Date('2026-07-05T09:00:00.000Z') },
        { amount: 0.2, createdAt: new Date('2026-07-05T09:30:00.000Z') }
      ]
    ]);

    const result = await adminDashboardService.getTimeseriesReport({
      from: new Date('2026-07-05T00:00:00.000Z'),
      to: new Date('2026-07-05T23:59:59.000Z'),
      granularity: 'day'
    });
    expect(result.points[0].directRental.grossPaymentAmount).toBe(300.3);
    expect(result.points[0].finance.topUpAmount).toBe(0.3);
  });

  it('links ORDER_GROUP wallet debits in finance transactions and AUCTION_ORDER filter', async () => {
    prisma.$transaction.mockResolvedValueOnce([
      [],
      [
        {
          id: '11111111-1111-4111-8111-111111111111',
          walletId: '22222222-2222-4222-8222-222222222222',
          userId: '33333333-3333-4333-8333-333333333333',
          paymentId: null,
          type: 'PAYMENT',
          status: 'SUCCEEDED',
          amount: 500000,
          currency: 'IDR',
          balanceBefore: 600000,
          balanceAfter: 100000,
          description: 'Group payment',
          referenceType: 'ORDER_GROUP',
          referenceId: '44444444-4444-4444-8444-444444444444',
          createdAt: new Date('2026-07-10T08:00:00.000Z'),
          user: null,
          payment: null
        }
      ]
    ]);

    const report = await adminDashboardService.getFinanceTransactionsReport({
      from: new Date('2026-07-01T00:00:00.000Z'),
      to: new Date('2026-07-13T00:00:00.000Z'),
      targetType: 'AUCTION_ORDER'
    });

    expect(prisma.walletTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            {
              OR: [{ payment: { is: { targetType: 'AUCTION_ORDER' } } }, { referenceType: 'ORDER_GROUP' }]
            }
          ])
        })
      })
    );
    expect(report.items[0].reconciliation.paymentLinked).toBe(true);
  });
});
