jest.mock('../../../config/prisma', () => ({
  $queryRaw: jest.fn(),
  $transaction: jest.fn(),
  order: {
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  },
  orderGroup: {
    findUnique: jest.fn(),
    updateMany: jest.fn()
  },
  notification: {
    create: jest.fn()
  },
  orderTimelineEvent: {
    create: jest.fn()
  },
  payment: {
    count: jest.fn(),
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn()
  },
  rentalOrder: {
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  },
  user: {
    findMany: jest.fn(),
    findUnique: jest.fn()
  },
  wallet: {
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  },
  walletTransaction: {
    create: jest.fn()
  }
}));

jest.mock('../../marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn()
}));

jest.mock('../../audit-logs/audit-log.service', () => ({
  create: jest.fn()
}));

jest.mock('../../idempotency/idempotency.service', () => ({
  execute: jest.fn()
}));

const prisma = require('../../../config/prisma');
const { ORDER_STATUSES, ORDER_TYPES } = require('../../../constants/orders');
const {
  PAYMENT_SIMULATION_MODES,
  PAYMENT_STATUSES,
  PAYMENT_TARGET_TYPES
} = require('../../../constants/payments');
const { RENTAL_ORDER_STATUSES } = require('../../../constants/rentals');
const { WALLET_TRANSACTION_TYPES } = require('../../../constants/wallets');
const ROLES = require('../../../constants/roles');
const { IDEMPOTENCY_OPERATIONS } = require('../../../constants/idempotency');
const auditLogService = require('../../audit-logs/audit-log.service');
const idempotencyService = require('../../idempotency/idempotency.service');
const marketplaceConfigService = require('../../marketplace-config/marketplace-config.service');
const paymentService = require('../payment.service');

const payerId = '11111111-1111-4111-8111-111111111111';
const walletId = '22222222-2222-4222-8222-222222222222';
const orderId = '33333333-3333-4333-8333-333333333333';
const rentalOrderId = '44444444-4444-4444-8444-444444444444';
const paymentId = '55555555-5555-4555-8555-555555555555';
const adminId = 'abababab-abab-4bab-8bab-abababababab';
const idempotencyKey = 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd';
const sellerId = '88888888-8888-4888-8888-888888888888';

const buyerAuth = {
  userId: payerId,
  roles: [ROLES.BUYER]
};

const adminAuth = {
  userId: adminId,
  roles: [ROLES.ADMIN]
};

function createUser(overrides = {}) {
  return {
    id: payerId,
    name: 'Buyer User',
    email: 'buyer@example.com',
    roles: [ROLES.BUYER],
    verificationStatus: 'VERIFIED',
    ...overrides
  };
}

function createBuyerDatabaseRecord(overrides = {}) {
  return {
    id: payerId,
    name: 'Buyer User',
    email: 'buyer@example.com',
    phone: null,
    emailVerifiedAt: null,
    verificationStatus: 'VERIFIED',
    status: 'ACTIVE',
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    roles: [
      {
        role: {
          name: ROLES.BUYER
        }
      }
    ],
    ...overrides
  };
}

function createSellerDatabaseRecord(overrides = {}) {
  return {
    id: sellerId,
    name: 'Seller User',
    email: 'seller@example.com',
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
    roles: [{ role: { name: ROLES.VENDOR } }],
    ...overrides
  };
}

function createWallet(overrides = {}) {
  return {
    id: walletId,
    userId: payerId,
    balance: 500000,
    currency: 'IDR',
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    ...overrides
  };
}

function createOrder(overrides = {}) {
  return {
    id: orderId,
    orderType: ORDER_TYPES.FORWARD_AUCTION,
    auctionId: '66666666-6666-4666-8666-666666666666',
    winningBidId: '77777777-7777-4777-8777-777777777777',
    buyerId: payerId,
    vendorId: sellerId,
    amount: 150000,
    currency: 'IDR',
    status: ORDER_STATUSES.PENDING_PAYMENT,
    notes: 'Catatan transaksi',
    specificationSnapshot: {
      version: 1,
      request: {
        title: 'Pengadaan layanan logistik',
        attributes: []
      },
      listing: null,
      availability: null
    },
    paymentExpiresAt: null,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    payment: null,
    ...overrides
  };
}

function createRentalOrder(overrides = {}) {
  return {
    id: rentalOrderId,
    buyerId: payerId,
    vendorId: sellerId,
    assetId: '99999999-9999-4999-8999-999999999999',
    availabilityId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    priceAmount: 200000,
    currency: 'IDR',
    status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
    notes: 'Catatan sewa',
    specificationSnapshot: {
      version: 1,
      request: null,
      listing: {
        name: 'Ruang Rapat Nusantara',
        attributes: []
      },
      availability: {
        startAt: '2026-07-30T01:00:00.000Z',
        endAt: '2026-07-30T05:00:00.000Z'
      }
    },
    paymentExpiresAt: null,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    payment: null,
    ...overrides
  };
}

function createPayment(overrides = {}) {
  return {
    id: paymentId,
    payerId,
    walletId,
    markedPaidById: null,
    targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
    simulationMode: PAYMENT_SIMULATION_MODES.WALLET,
    orderId,
    rentalOrderId: null,
    amount: 150000,
    currency: 'IDR',
    status: PAYMENT_STATUSES.SUCCEEDED,
    paidAt: new Date('2026-07-01T01:00:00.000Z'),
    markedPaidNote: null,
    failedReason: null,
    receiptNumber: 'SIM-20260701-555555555555',
    receiptSnapshot: {
      version: 1,
      receiptNumber: 'SIM-20260701-555555555555'
    },
    createdAt: new Date('2026-07-01T01:00:00.000Z'),
    updatedAt: new Date('2026-07-01T01:00:00.000Z'),
    payer: {
      id: payerId,
      name: 'Buyer User',
      email: 'buyer@example.com',
      verificationStatus: 'UNVERIFIED'
    },
    wallet: createWallet({
      balance: 350000
    }),
    markedPaidBy: null,
    order: createOrder({
      status: ORDER_STATUSES.CONFIRMED
    }),
    rentalOrder: null,
    ...overrides
  };
}

describe('Payment service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.user.findMany.mockResolvedValue([createBuyerDatabaseRecord(), createSellerDatabaseRecord()]);
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: false,
      buyerKycThresholdAmount: null,
      defaultCurrency: 'IDR',
      paymentSimulationMode: PAYMENT_SIMULATION_MODES.WALLET
    });
    auditLogService.create.mockResolvedValue({});
    idempotencyService.execute.mockImplementation(async ({ handler }) => ({
      data: await handler(prisma),
      replayed: false
    }));
    prisma.wallet.updateMany.mockResolvedValue({
      count: 1
    });
    prisma.order.updateMany.mockResolvedValue({ count: 1 });
    prisma.rentalOrder.updateMany.mockResolvedValue({ count: 1 });
    prisma.user.findUnique.mockImplementation(({ where }) =>
      Promise.resolve(where.id === payerId ? createBuyerDatabaseRecord() : createSellerDatabaseRecord())
    );
    prisma.$transaction.mockImplementation(async (input) =>
      typeof input === 'function' ? input(prisma) : Promise.all(input)
    );
  });

  it('pays auction order from wallet balance', async () => {
    prisma.order.findUnique.mockResolvedValue(createOrder());
    prisma.wallet.findUnique.mockResolvedValueOnce(createWallet()).mockResolvedValueOnce(
      createWallet({
        balance: 350000
      })
    );
    prisma.order.update.mockResolvedValue(
      createOrder({
        status: ORDER_STATUSES.CONFIRMED
      })
    );
    prisma.payment.create.mockResolvedValue(createPayment());
    prisma.walletTransaction.create.mockResolvedValue({});
    prisma.notification.create.mockResolvedValue({});
    prisma.orderTimelineEvent.create.mockResolvedValue({});

    const payload = {
      targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      targetId: orderId
    };
    const result = await paymentService.create(buyerAuth, createUser(), payload, idempotencyKey);

    expect(idempotencyService.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: payerId,
        operation: IDEMPOTENCY_OPERATIONS.WALLET_PAYMENT,
        key: idempotencyKey,
        payload,
        handler: expect.any(Function)
      })
    );

    expect(prisma.wallet.updateMany).toHaveBeenCalledWith({
      where: {
        id: walletId,
        balance: {
          gte: 150000
        }
      },
      data: {
        balance: {
          decrement: 150000
        }
      }
    });
    expect(prisma.order.updateMany).toHaveBeenCalledWith({
      where: {
        id: orderId,
        status: ORDER_STATUSES.PENDING_PAYMENT
      },
      data: {
        status: ORDER_STATUSES.CONFIRMED,
        confirmedAt: expect.any(Date)
      }
    });
    expect(prisma.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          payerId,
          walletId,
          markedPaidById: null,
          targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
          simulationMode: PAYMENT_SIMULATION_MODES.WALLET,
          orderId,
          rentalOrderId: null,
          amount: 150000,
          status: PAYMENT_STATUSES.SUCCEEDED,
          receiptNumber: expect.stringMatching(/^SIM-\d{8}-[A-F0-9]{12}$/),
          receiptSnapshot: expect.objectContaining({
            version: 1,
            payment: expect.objectContaining({
              status: PAYMENT_STATUSES.SUCCEEDED,
              simulationMode: PAYMENT_SIMULATION_MODES.WALLET
            }),
            transaction: expect.objectContaining({
              targetId: orderId,
              title: 'Pengadaan layanan logistik'
            }),
            parties: {
              buyer: expect.objectContaining({
                id: payerId
              }),
              seller: expect.objectContaining({
                id: sellerId
              })
            }
          })
        })
      })
    );
    expect(prisma.walletTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        walletId,
        userId: payerId,
        paymentId,
        type: WALLET_TRANSACTION_TYPES.PAYMENT,
        amount: 150000,
        balanceBefore: 500000,
        balanceAfter: 350000,
        referenceType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        referenceId: orderId
      })
    });
    expect(prisma.orderTimelineEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        orderId,
        eventType: 'PAYMENT_SUCCEEDED',
        fromStatus: ORDER_STATUSES.PENDING_PAYMENT,
        toStatus: ORDER_STATUSES.CONFIRMED
      })
    });
    expect(result.data.status).toBe(PAYMENT_STATUSES.SUCCEEDED);
    expect(result.data.simulationMode).toBe(PAYMENT_SIMULATION_MODES.WALLET);
    expect(result.replayed).toBe(false);
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: payerId,
        type: 'PAYMENT_SUCCEEDED',
        referenceType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        referenceId: orderId
      })
    });
    expect(auditLogService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: payerId,
        action: 'WALLET_PAYMENT_SUCCEEDED',
        entityType: 'Payment',
        entityId: paymentId,
        metadata: expect.objectContaining({
          simulationMode: PAYMENT_SIMULATION_MODES.WALLET,
          walletId
        })
      }),
      prisma
    );
  });

  it('pays rental order from wallet balance', async () => {
    prisma.rentalOrder.findUnique.mockResolvedValue(createRentalOrder());
    prisma.wallet.findUnique.mockResolvedValueOnce(createWallet()).mockResolvedValueOnce(
      createWallet({
        balance: 300000
      })
    );
    prisma.rentalOrder.update.mockResolvedValue(
      createRentalOrder({
        status: RENTAL_ORDER_STATUSES.CONFIRMED
      })
    );
    prisma.payment.create.mockResolvedValue(
      createPayment({
        targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
        orderId: null,
        rentalOrderId,
        amount: 200000,
        order: null,
        rentalOrder: createRentalOrder({
          status: RENTAL_ORDER_STATUSES.CONFIRMED
        })
      })
    );
    prisma.walletTransaction.create.mockResolvedValue({});
    prisma.notification.create.mockResolvedValue({});
    prisma.orderTimelineEvent.create.mockResolvedValue({});

    const result = await paymentService.create(buyerAuth, createUser(), {
      targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      targetId: rentalOrderId
    });

    expect(prisma.rentalOrder.updateMany).toHaveBeenCalledWith({
      where: {
        id: rentalOrderId,
        status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT
      },
      data: {
        status: RENTAL_ORDER_STATUSES.CONFIRMED,
        confirmedAt: expect.any(Date)
      }
    });
    expect(prisma.orderTimelineEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
        rentalOrderId,
        eventType: 'PAYMENT_SUCCEEDED',
        fromStatus: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
        toStatus: RENTAL_ORDER_STATUSES.CONFIRMED
      })
    });
    expect(result.data.targetType).toBe(PAYMENT_TARGET_TYPES.RENTAL_ORDER);
    expect(result.data.rentalOrderId).toBe(rentalOrderId);
  });

  it('rejects a rental payment after its persisted deadline', async () => {
    prisma.rentalOrder.findUnique.mockResolvedValue(
      createRentalOrder({
        paymentExpiresAt: new Date('2000-01-01T00:00:00.000Z')
      })
    );

    await expect(
      paymentService.create(buyerAuth, createUser(), {
        targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
        targetId: rentalOrderId
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Payment deadline has expired'
    });

    expect(prisma.wallet.findUnique).not.toHaveBeenCalled();
    expect(prisma.rentalOrder.updateMany).not.toHaveBeenCalled();
    expect(prisma.payment.create).not.toHaveBeenCalled();
  });

  it('rejects an auction-order payment after its persisted deadline', async () => {
    prisma.order.findUnique.mockResolvedValue(
      createOrder({
        paymentExpiresAt: new Date('2000-01-01T00:00:00.000Z')
      })
    );

    await expect(
      paymentService.create(buyerAuth, createUser(), {
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        targetId: orderId
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Payment deadline has expired'
    });

    expect(prisma.wallet.findUnique).not.toHaveBeenCalled();
    expect(prisma.order.updateMany).not.toHaveBeenCalled();
    expect(prisma.payment.create).not.toHaveBeenCalled();
  });

  it('rejects payment when wallet balance is insufficient', async () => {
    prisma.order.findUnique.mockResolvedValue(createOrder());
    prisma.wallet.findUnique.mockResolvedValue(
      createWallet({
        balance: 100000
      })
    );
    prisma.wallet.updateMany.mockResolvedValue({
      count: 0
    });

    await expect(
      paymentService.create(buyerAuth, createUser(), {
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        targetId: orderId
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Insufficient wallet balance'
    });

    expect(prisma.payment.create).not.toHaveBeenCalled();
  });

  it('rejects an atomic wallet debit when another transaction already consumed the balance', async () => {
    prisma.order.findUnique.mockResolvedValue(createOrder());
    prisma.wallet.findUnique.mockResolvedValue(createWallet());
    prisma.wallet.updateMany.mockResolvedValue({
      count: 0
    });

    await expect(
      paymentService.create(buyerAuth, createUser(), {
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        targetId: orderId
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Insufficient wallet balance'
    });

    expect(prisma.wallet.updateMany).toHaveBeenCalledWith({
      where: {
        id: walletId,
        balance: {
          gte: 150000
        }
      },
      data: {
        balance: {
          decrement: 150000
        }
      }
    });
    expect(prisma.payment.create).not.toHaveBeenCalled();
  });

  it('rejects payment when target already has payment', async () => {
    prisma.order.findUnique.mockResolvedValue(
      createOrder({
        payment: createPayment()
      })
    );

    await expect(
      paymentService.create(buyerAuth, createUser(), {
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        targetId: orderId
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Payment already exists for this target'
    });

    expect(prisma.wallet.findUnique).not.toHaveBeenCalled();
  });

  it('maps a concurrent target payment unique conflict to a business conflict', async () => {
    idempotencyService.execute.mockRejectedValue({
      code: 'P2002',
      meta: {
        target: ['rental_order_id']
      }
    });

    await expect(
      paymentService.create(
        buyerAuth,
        createUser(),
        {
          targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
          targetId: rentalOrderId
        },
        idempotencyKey
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Payment already exists for this target'
    });
  });

  it('rejects payment at the KYC threshold before reading wallet balance', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: false,
      buyerKycThresholdAmount: 150000,
      defaultCurrency: 'IDR',
      paymentSimulationMode: PAYMENT_SIMULATION_MODES.WALLET
    });
    prisma.order.findUnique.mockResolvedValue(createOrder());
    prisma.user.findMany.mockResolvedValue([
      createBuyerDatabaseRecord({
        verificationStatus: 'UNVERIFIED'
      }),
      createSellerDatabaseRecord()
    ]);

    await expect(
      paymentService.create(
        buyerAuth,
        createUser({
          verificationStatus: 'UNVERIFIED'
        }),
        {
          targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
          targetId: orderId
        }
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('KYC')
    });

    expect(prisma.wallet.findUnique).not.toHaveBeenCalled();
    expect(prisma.payment.create).not.toHaveBeenCalled();
  });

  it('rejects payment target in a currency outside the marketplace configuration', async () => {
    prisma.order.findUnique.mockResolvedValue(
      createOrder({
        currency: 'USD'
      })
    );

    await expect(
      paymentService.create(buyerAuth, createUser(), {
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        targetId: orderId
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Currency must match marketplace default currency IDR'
    });

    expect(prisma.wallet.findUnique).not.toHaveBeenCalled();
    expect(prisma.payment.create).not.toHaveBeenCalled();
  });

  it('rejects wallet payment when marketplace uses mark-as-paid mode', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: false,
      buyerKycThresholdAmount: null,
      defaultCurrency: 'IDR',
      paymentSimulationMode: PAYMENT_SIMULATION_MODES.MARK_AS_PAID
    });

    await expect(
      paymentService.create(buyerAuth, createUser(), {
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        targetId: orderId
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Wallet payment is disabled while payment simulation mode is MARK_AS_PAID'
    });

    expect(prisma.order.findUnique).not.toHaveBeenCalled();
    expect(prisma.wallet.findUnique).not.toHaveBeenCalled();
  });

  it('allows admin to mark a pending target as paid without a wallet debit', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: false,
      buyerKycThresholdAmount: null,
      defaultCurrency: 'IDR',
      paymentSimulationMode: PAYMENT_SIMULATION_MODES.MARK_AS_PAID
    });
    prisma.order.findUnique.mockResolvedValue(createOrder());
    prisma.user.findUnique.mockResolvedValue(createBuyerDatabaseRecord());
    prisma.order.update.mockResolvedValue(
      createOrder({
        status: ORDER_STATUSES.CONFIRMED
      })
    );
    prisma.payment.create.mockResolvedValue(
      createPayment({
        walletId: null,
        markedPaidById: adminId,
        simulationMode: PAYMENT_SIMULATION_MODES.MARK_AS_PAID,
        markedPaidNote: 'Transfer bank simulasi sudah diverifikasi',
        wallet: null,
        markedPaidBy: {
          id: adminId,
          name: 'Admin User',
          email: 'admin@example.com',
          verificationStatus: 'VERIFIED'
        }
      })
    );
    prisma.notification.create.mockResolvedValue({});
    prisma.orderTimelineEvent.create.mockResolvedValue({});

    const markAsPaidPayload = {
      targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      targetId: orderId,
      note: 'Transfer bank simulasi sudah diverifikasi'
    };
    const result = await paymentService.markAsPaid(adminAuth, markAsPaidPayload, idempotencyKey);

    expect(idempotencyService.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: adminId,
        operation: IDEMPOTENCY_OPERATIONS.PAYMENT_MARK_AS_PAID,
        key: idempotencyKey,
        payload: markAsPaidPayload,
        handler: expect.any(Function)
      })
    );

    expect(prisma.wallet.findUnique).not.toHaveBeenCalled();
    expect(prisma.wallet.update).not.toHaveBeenCalled();
    expect(prisma.wallet.updateMany).not.toHaveBeenCalled();
    expect(prisma.walletTransaction.create).not.toHaveBeenCalled();
    expect(prisma.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          payerId,
          walletId: null,
          markedPaidById: adminId,
          simulationMode: PAYMENT_SIMULATION_MODES.MARK_AS_PAID,
          markedPaidNote: 'Transfer bank simulasi sudah diverifikasi',
          status: PAYMENT_STATUSES.SUCCEEDED,
          receiptNumber: expect.stringMatching(/^SIM-\d{8}-[A-F0-9]{12}$/),
          receiptSnapshot: expect.objectContaining({
            payment: expect.objectContaining({
              simulationMode: PAYMENT_SIMULATION_MODES.MARK_AS_PAID,
              markedPaidNote: 'Transfer bank simulasi sudah diverifikasi'
            })
          })
        })
      })
    );
    expect(prisma.orderTimelineEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorId: adminId,
        eventType: 'PAYMENT_SUCCEEDED',
        fromStatus: ORDER_STATUSES.PENDING_PAYMENT,
        toStatus: ORDER_STATUSES.CONFIRMED,
        metadata: expect.objectContaining({
          simulationMode: PAYMENT_SIMULATION_MODES.MARK_AS_PAID
        })
      })
    });
    expect(auditLogService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: adminId,
        action: 'PAYMENT_MARKED_AS_PAID',
        entityId: paymentId,
        metadata: expect.objectContaining({
          buyerId: payerId,
          simulationMode: PAYMENT_SIMULATION_MODES.MARK_AS_PAID
        })
      }),
      prisma
    );
    expect(result.data.walletId).toBeNull();
    expect(result.data.markedPaidById).toBe(adminId);
    expect(result.data.simulationMode).toBe(PAYMENT_SIMULATION_MODES.MARK_AS_PAID);
  });

  it('rejects mark-as-paid when marketplace uses wallet mode', async () => {
    await expect(
      paymentService.markAsPaid(adminAuth, {
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        targetId: orderId
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Mark-as-paid is disabled while payment simulation mode is WALLET'
    });

    expect(prisma.order.findUnique).not.toHaveBeenCalled();
    expect(prisma.payment.create).not.toHaveBeenCalled();
  });

  it('enforces buyer KYC threshold before admin marks payment as paid', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: false,
      buyerKycThresholdAmount: 150000,
      defaultCurrency: 'IDR',
      paymentSimulationMode: PAYMENT_SIMULATION_MODES.MARK_AS_PAID
    });
    prisma.order.findUnique.mockResolvedValue(createOrder());
    prisma.user.findMany.mockResolvedValue([
      createBuyerDatabaseRecord({
        verificationStatus: 'UNVERIFIED'
      }),
      createSellerDatabaseRecord()
    ]);
    prisma.user.findUnique.mockResolvedValue(
      createBuyerDatabaseRecord({
        verificationStatus: 'UNVERIFIED'
      })
    );

    await expect(
      paymentService.markAsPaid(adminAuth, {
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        targetId: orderId
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('KYC')
    });

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.payment.create).not.toHaveBeenCalled();
  });

  it('rejects mark-as-paid when invoked without admin role', async () => {
    await expect(
      paymentService.markAsPaid(buyerAuth, {
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        targetId: orderId
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Only admin can mark a payment as paid'
    });

    expect(marketplaceConfigService.ensureConfig).not.toHaveBeenCalled();
  });

  it('returns an auction receipt to the related buyer', async () => {
    const receiptSnapshot = {
      version: 1,
      receiptNumber: 'SIM-20260701-555555555555'
    };
    prisma.payment.findUnique.mockResolvedValue({
      status: PAYMENT_STATUSES.SUCCEEDED,
      receiptSnapshot,
      order: {
        buyerId: payerId,
        vendorId: sellerId
      },
      rentalOrder: null
    });

    await expect(
      paymentService.getReceipt(PAYMENT_TARGET_TYPES.AUCTION_ORDER, orderId, buyerAuth)
    ).resolves.toEqual(receiptSnapshot);
    expect(prisma.payment.findUnique).toHaveBeenCalledWith({
      where: {
        orderId
      },
      select: expect.any(Object)
    });
  });

  it('returns a rental receipt to the related seller', async () => {
    const receiptSnapshot = {
      version: 1,
      receiptNumber: 'SIM-20260701-555555555555'
    };
    prisma.payment.findUnique.mockResolvedValue({
      status: PAYMENT_STATUSES.SUCCEEDED,
      receiptSnapshot,
      order: null,
      rentalOrder: {
        buyerId: payerId,
        vendorId: sellerId
      }
    });

    await expect(
      paymentService.getReceipt(PAYMENT_TARGET_TYPES.RENTAL_ORDER, rentalOrderId, {
        userId: sellerId,
        roles: [ROLES.VENDOR]
      })
    ).resolves.toEqual(receiptSnapshot);
  });

  it('allows admin to read a related payment receipt', async () => {
    const receiptSnapshot = {
      version: 1,
      receiptNumber: 'SIM-20260701-555555555555'
    };
    prisma.payment.findUnique.mockResolvedValue({
      status: PAYMENT_STATUSES.SUCCEEDED,
      receiptSnapshot,
      order: {
        buyerId: payerId,
        vendorId: sellerId
      },
      rentalOrder: null
    });

    await expect(
      paymentService.getReceipt(PAYMENT_TARGET_TYPES.AUCTION_ORDER, orderId, adminAuth)
    ).resolves.toEqual(receiptSnapshot);
  });

  it('blocks unrelated users from reading a payment receipt', async () => {
    prisma.payment.findUnique.mockResolvedValue({
      status: PAYMENT_STATUSES.SUCCEEDED,
      receiptSnapshot: {
        version: 1
      },
      order: {
        buyerId: payerId,
        vendorId: sellerId
      },
      rentalOrder: null
    });

    await expect(
      paymentService.getReceipt(PAYMENT_TARGET_TYPES.AUCTION_ORDER, orderId, {
        userId: '99999999-9999-4999-8999-999999999998',
        roles: [ROLES.BUYER]
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Payment receipt access is not allowed'
    });
  });

  it('reports when a target does not have a completed receipt', async () => {
    prisma.payment.findUnique.mockResolvedValue({
      status: PAYMENT_STATUSES.PENDING,
      receiptSnapshot: null,
      order: {
        buyerId: payerId,
        vendorId: sellerId
      },
      rentalOrder: null
    });

    await expect(
      paymentService.getReceipt(PAYMENT_TARGET_TYPES.AUCTION_ORDER, orderId, buyerAuth)
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Payment receipt is not available'
    });
  });

  it('allows paying a FORWARD_AUCTION order before bookingEndAt and rejects once bookingEndAt has passed', async () => {
    const now = Date.now();
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: false,
      buyerKycThresholdAmount: null,
      defaultCurrency: 'IDR',
      paymentSimulationMode: PAYMENT_SIMULATION_MODES.MARK_AS_PAID
    });
    prisma.order.findUnique.mockResolvedValueOnce(
      createOrder({
        orderType: 'FORWARD_AUCTION',
        bookingStartAt: new Date(now - 3600_000),
        bookingEndAt: new Date(now + 3600_000),
        paymentExpiresAt: new Date(now + 1800_000)
      })
    );
    prisma.user.findUnique.mockResolvedValue(createBuyerDatabaseRecord());
    prisma.order.updateMany.mockResolvedValueOnce({ count: 1 });
    prisma.payment.create.mockResolvedValueOnce(
      createPayment({ simulationMode: PAYMENT_SIMULATION_MODES.MARK_AS_PAID })
    );
    prisma.order.update.mockResolvedValueOnce(createOrder({ status: ORDER_STATUSES.CONFIRMED }));
    prisma.notification.create.mockResolvedValue({});
    prisma.orderTimelineEvent.create.mockResolvedValue({});

    const paid = await paymentService.markAsPaid(
      adminAuth,
      { targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER, targetId: orderId, note: 'Admin confirm' },
      'idem-forward-open'
    );
    expect(paid.data.status).toBe(PAYMENT_STATUSES.SUCCEEDED);

    prisma.order.findUnique.mockResolvedValueOnce(
      createOrder({
        orderType: 'FORWARD_AUCTION',
        bookingStartAt: new Date(now - 7200_000),
        bookingEndAt: new Date(now - 1000),
        paymentExpiresAt: new Date(now + 1800_000)
      })
    );

    await expect(
      paymentService.markAsPaid(
        adminAuth,
        { targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER, targetId: orderId, note: 'Admin confirm' },
        'idem-forward-ended'
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('Waktu layanan sudah berakhir')
    });
  });

  it('batches buyer and multi-seller actor validation in settleOrderGroup without N+1 user lookups', async () => {
    const sellerTwoId = '22222222-2222-4222-8222-222222222299';
    const orderTwoId = '88888888-8888-4888-8888-888888888899';
    const futureStart = new Date(Date.now() + 86_400_000);
    const futureExpiry = new Date(Date.now() + 3_600_000);

    prisma.orderGroup.findUnique.mockResolvedValue({
      id: '99999999-9999-4999-8999-999999999991',
      buyerId: payerId,
      status: ORDER_STATUSES.PENDING_PAYMENT,
      totalAmount: 250000,
      currency: 'IDR',
      paymentExpiresAt: futureExpiry,
      orders: [{ id: orderId }, { id: orderTwoId }]
    });
    prisma.order.findUnique
      .mockResolvedValueOnce(
        createOrder({
          id: orderId,
          vendorId: sellerId,
          amount: 150000,
          bookingStartAt: futureStart,
          paymentExpiresAt: futureExpiry
        })
      )
      .mockResolvedValueOnce(
        createOrder({
          id: orderTwoId,
          vendorId: sellerTwoId,
          amount: 100000,
          bookingStartAt: futureStart,
          paymentExpiresAt: futureExpiry
        })
      );
    prisma.user.findMany.mockResolvedValue([
      createBuyerDatabaseRecord(),
      createSellerDatabaseRecord(),
      createSellerDatabaseRecord({
        id: sellerTwoId,
        name: 'Seller Two',
        email: 'seller2@example.com'
      })
    ]);
    prisma.wallet.findUnique
      .mockResolvedValueOnce(createWallet({ balance: 500000 }))
      .mockResolvedValueOnce(createWallet({ balance: 250000 }));
    prisma.payment.create.mockResolvedValue({});
    prisma.order.updateMany.mockResolvedValue({ count: 1 });
    prisma.orderGroup.updateMany.mockResolvedValue({ count: 1 });
    prisma.walletTransaction.create.mockResolvedValue({});
    prisma.notification.create.mockResolvedValue({});
    prisma.orderTimelineEvent.create.mockResolvedValue({});

    const settledGroupId = await paymentService.settleOrderGroup(
      prisma,
      buyerAuth,
      '99999999-9999-4999-8999-999999999991',
      PAYMENT_SIMULATION_MODES.WALLET
    );

    expect(settledGroupId).toBe('99999999-9999-4999-8999-999999999991');
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [payerId, sellerId, sellerTwoId].sort() } }
      })
    );
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.payment.create).toHaveBeenCalledTimes(2);
  });
});
