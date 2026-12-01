// Coalescing is covered by availability-release and real PostgreSQL regression tests.
jest.mock('../../availabilities/availability-release.service', () => ({
  releaseAvailability: jest.fn((tx, id) =>
    tx.assetAvailability.updateMany({
      where: { id, status: 'RESERVED' },
      data: { status: 'AVAILABLE' }
    })
  )
}));

jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  $queryRaw: jest.fn().mockResolvedValue([]),
  assetAvailability: {
    updateMany: jest.fn()
  },
  order: {
    count: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  },
  orderTimelineEvent: {
    create: jest.fn()
  },
  notification: {
    create: jest.fn()
  }
}));

const prisma = require('../../../config/prisma');
const { ORDER_STATUSES, ORDER_TYPES } = require('../../../constants/orders');
const ROLES = require('../../../constants/roles');
const orderService = require('../order.service');
const notificationService = require('../../notifications/notification.service');

const orderId = '11111111-1111-4111-8111-111111111111';
const auctionId = '22222222-2222-4222-8222-222222222222';
const winningBidId = '33333333-3333-4333-8333-333333333333';
const buyerId = '44444444-4444-4444-8444-444444444444';
const vendorId = '55555555-5555-4555-8555-555555555555';

const buyerAuth = {
  userId: buyerId,
  roles: [ROLES.BUYER]
};

const vendorAuth = {
  userId: vendorId,
  roles: [ROLES.VENDOR]
};

const adminAuth = {
  userId: '66666666-6666-4666-8666-666666666666',
  roles: [ROLES.ADMIN]
};

function createOrder(overrides = {}) {
  return {
    id: orderId,
    orderType: ORDER_TYPES.FORWARD_AUCTION,
    auctionId,
    winningBidId,
    buyerId,
    vendorId,
    assetId: '77777777-7777-4777-8777-777777777777',
    availabilityId: '88888888-8888-4888-8888-888888888888',
    serviceRequestId: null,
    bookingStartAt: new Date('2026-07-01T01:00:00.000Z'),
    bookingEndAt: new Date('2026-07-01T03:00:00.000Z'),
    unitPriceAmount: 150000,
    durationUnit: 'booking',
    billableUnits: 1,
    amount: 150000,
    currency: 'IDR',
    status: ORDER_STATUSES.PENDING_PAYMENT,
    notes: null,
    paymentExpiresAt: new Date('2099-07-01T00:30:00.000Z'),
    confirmedAt: null,
    cancelledAt: null,
    completedAt: null,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    buyer: {
      id: buyerId,
      name: 'Buyer User',
      email: 'buyer@example.com',
      verificationStatus: 'UNVERIFIED'
    },
    vendor: {
      id: vendorId,
      name: 'Vendor User',
      email: 'vendor@example.com',
      verificationStatus: 'VERIFIED'
    },
    auction: {
      id: auctionId,
      title: 'Secure Document Delivery Auction',
      auctionType: 'FORWARD',
      status: 'CLOSED',
      startAt: new Date('2026-07-01T00:00:00.000Z'),
      endAt: new Date('2026-07-01T01:00:00.000Z')
    },
    winningBid: {
      id: winningBidId,
      bidderId: buyerId,
      amount: 150000,
      currency: 'IDR',
      status: 'WINNING',
      submittedAt: new Date('2026-07-01T00:30:00.000Z')
    },
    asset: null,
    availability: null,
    serviceRequest: null,
    ...overrides
  };
}

function createTimelineEvent(overrides = {}) {
  return {
    id: '99999999-9999-4999-8999-999999999999',
    targetType: 'AUCTION_ORDER',
    orderId,
    rentalOrderId: null,
    actorId: buyerId,
    eventType: 'CREATED',
    fromStatus: null,
    toStatus: ORDER_STATUSES.PENDING_PAYMENT,
    title: 'Order dibuat',
    message: 'Order dibuat dan menunggu pembayaran.',
    metadata: null,
    occurredAt: new Date('2026-07-01T00:00:00.000Z'),
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    actor: {
      id: buyerId,
      name: 'Buyer User',
      email: 'buyer@example.com'
    },
    ...overrides
  };
}

describe('Order service', () => {
  describe('reverse Seller readiness', () => {
    let notify;
    beforeEach(() => {
      notify = jest.spyOn(notificationService, 'createManyForUsers').mockResolvedValue([]);
    });
    afterEach(() => notify.mockRestore());
    it('records readiness once without changing the paid order amount, dates or status', async () => {
      const existing = createOrder({ orderType: 'REVERSE_AUCTION', status: 'CONFIRMED' });
      const updated = {
        ...existing,
        sellerAcknowledgedAt: new Date(),
        sellerAcknowledgementNote: 'Unit siap'
      };
      prisma.order.findUnique.mockResolvedValueOnce(existing).mockResolvedValueOnce(updated);
      prisma.order.updateMany.mockResolvedValue({ count: 1 });
      prisma.orderTimelineEvent.create.mockResolvedValue(
        createTimelineEvent({ eventType: 'STATUS_CHANGED' })
      );
      const result = await orderService.acknowledge(orderId, vendorAuth, { note: 'Unit siap' });
      expect(result).toMatchObject({
        status: 'CONFIRMED',
        amount: 150000,
        sellerAcknowledgementNote: 'Unit siap'
      });
      expect(prisma.order.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { sellerAcknowledgedAt: expect.any(Date), sellerAcknowledgementNote: 'Unit siap' }
        })
      );
      expect(notify).toHaveBeenCalledWith(
        prisma,
        expect.arrayContaining([
          expect.objectContaining({
            userId: buyerId,
            type: 'ORDER_ACKNOWLEDGED',
            referenceType: 'AUCTION_ORDER',
            referenceId: orderId
          })
        ])
      );
    });
    it('does not duplicate events or overwrite the first note on retries', async () => {
      prisma.order.findUnique.mockResolvedValue(
        createOrder({
          orderType: 'REVERSE_AUCTION',
          status: 'CONFIRMED',
          sellerAcknowledgedAt: new Date(),
          sellerAcknowledgementNote: 'First note'
        })
      );
      const result = await orderService.acknowledge(orderId, vendorAuth, { note: 'Different retry' });
      expect(result.sellerAcknowledgementNote).toBe('First note');
      expect(prisma.order.updateMany).not.toHaveBeenCalled();
      expect(prisma.orderTimelineEvent.create).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    });
    it.each([buyerAuth, adminAuth, { userId: 'other-seller', roles: ['VENDOR'] }])(
      'rejects an actor other than the assigned Seller',
      async (actor) => {
        prisma.order.findUnique.mockResolvedValue(
          createOrder({ orderType: 'REVERSE_AUCTION', status: 'CONFIRMED' })
        );
        await expect(orderService.acknowledge(orderId, actor)).rejects.toMatchObject({ statusCode: 403 });
        expect(prisma.order.updateMany).not.toHaveBeenCalled();
      }
    );
    it.each(['PENDING_PAYMENT', 'CANCELLED', 'COMPLETED'])('rejects readiness in %s', async (status) => {
      prisma.order.findUnique.mockResolvedValue(createOrder({ orderType: 'REVERSE_AUCTION', status }));
      await expect(orderService.acknowledge(orderId, vendorAuth)).rejects.toMatchObject({ statusCode: 409 });
    });
    it('does not expand forward auction behavior and enforces the backend note limit', async () => {
      prisma.order.findUnique.mockResolvedValue(createOrder({ status: 'CONFIRMED' }));
      await expect(orderService.acknowledge(orderId, vendorAuth)).rejects.toMatchObject({ statusCode: 409 });
      await expect(
        orderService.acknowledge(orderId, vendorAuth, { note: 'x'.repeat(501) })
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(async (operations) => {
      if (typeof operations === 'function') {
        return operations(prisma);
      }

      return Promise.all(operations);
    });
  });

  it('lists orders for admin users', async () => {
    prisma.order.count.mockResolvedValue(1);
    prisma.order.findMany.mockResolvedValue([createOrder()]);

    const result = await orderService.list({
      status: ORDER_STATUSES.PENDING_PAYMENT,
      orderType: ORDER_TYPES.FORWARD_AUCTION,
      search: 'Buyer User',
      page: 1,
      limit: 20
    });

    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: ORDER_STATUSES.PENDING_PAYMENT,
          orderType: ORDER_TYPES.FORWARD_AUCTION,
          OR: expect.arrayContaining([
            {
              buyer: {
                is: {
                  OR: [
                    { name: { contains: 'Buyer User', mode: 'insensitive' } },
                    { email: { contains: 'Buyer User', mode: 'insensitive' } }
                  ]
                }
              }
            },
            { auction: { is: { title: { contains: 'Buyer User', mode: 'insensitive' } } } }
          ])
        }
      })
    );
    expect(result.items).toHaveLength(1);
  });

  it('lists orders related to current user', async () => {
    prisma.order.count.mockResolvedValue(1);
    prisma.order.findMany.mockResolvedValue([createOrder()]);

    const result = await orderService.listMine(buyerAuth, {
      page: 1,
      limit: 20
    });

    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            {
              buyerId
            },
            {
              vendorId: buyerId
            }
          ]
        }
      })
    );
    expect(result.items[0].id).toBe(orderId);
  });

  it('allows vendor to retrieve related order detail', async () => {
    prisma.order.findUnique.mockResolvedValue(createOrder());

    const result = await orderService.getById(orderId, vendorAuth);

    expect(result.id).toBe(orderId);
    expect(result.vendorId).toBe(vendorId);
  });

  it('rejects unrelated user from retrieving order detail', async () => {
    prisma.order.findUnique.mockResolvedValue(createOrder());

    await expect(
      orderService.getById(orderId, {
        userId: '99999999-9999-4999-8999-999999999999',
        roles: [ROLES.BUYER]
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Order access is not allowed'
    });
  });

  it('lists timeline for related order users', async () => {
    prisma.order.findUnique.mockResolvedValue(
      createOrder({
        timeline: [createTimelineEvent()]
      })
    );

    const result = await orderService.listTimeline(orderId, vendorAuth);

    expect(prisma.order.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: orderId
        },
        include: expect.objectContaining({
          timeline: expect.any(Object)
        })
      })
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: '99999999-9999-4999-8999-999999999999',
      targetType: 'AUCTION_ORDER',
      orderId,
      eventType: 'CREATED',
      actor: {
        id: buyerId,
        name: 'Buyer User'
      }
    });
  });

  it('rejects unrelated user from listing order timeline', async () => {
    prisma.order.findUnique.mockResolvedValue(
      createOrder({
        timeline: [createTimelineEvent()]
      })
    );

    await expect(
      orderService.listTimeline(orderId, {
        userId: '99999999-9999-4999-8999-999999999998',
        roles: [ROLES.BUYER]
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Order access is not allowed'
    });
  });

  it('cancels pending payment order', async () => {
    prisma.order.findUnique.mockResolvedValueOnce(createOrder()).mockResolvedValueOnce(
      createOrder({
        status: ORDER_STATUSES.CANCELLED,
        cancelledAt: new Date('2026-07-01T02:00:00.000Z')
      })
    );
    prisma.order.updateMany.mockResolvedValue({ count: 1 });
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 1 });
    prisma.notification.create.mockResolvedValue({});
    prisma.orderTimelineEvent.create.mockResolvedValue({});

    const result = await orderService.cancel(orderId, buyerAuth);

    expect(prisma.order.updateMany).toHaveBeenCalledWith({
      where: {
        id: orderId,
        status: ORDER_STATUSES.PENDING_PAYMENT
      },
      data: {
        status: ORDER_STATUSES.CANCELLED,
        cancelledAt: expect.any(Date)
      }
    });
    expect(prisma.assetAvailability.updateMany).toHaveBeenCalledWith({
      where: {
        id: '88888888-8888-4888-8888-888888888888',
        status: 'RESERVED'
      },
      data: {
        status: 'AVAILABLE'
      }
    });
    expect(result.status).toBe(ORDER_STATUSES.CANCELLED);
    expect(prisma.orderTimelineEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        targetType: 'AUCTION_ORDER',
        orderId,
        eventType: 'CANCELLED',
        fromStatus: ORDER_STATUSES.PENDING_PAYMENT,
        toStatus: ORDER_STATUSES.CANCELLED,
        metadata: {
          reason: 'MANUAL_CANCEL',
          cancellationReason: null,
          availabilityReleased: true
        }
      })
    });
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: buyerId,
        type: 'ORDER_CANCELLED',
        referenceId: orderId
      })
    });
  });

  it.each([buyerAuth, vendorAuth, adminAuth])(
    'rejects paid cancellation without side effects',
    async (auth) => {
      prisma.order.findUnique.mockResolvedValue(createOrder({ status: 'CONFIRMED' }));
      await expect(orderService.cancel(orderId, auth, { reason: 'Test cancellation' })).rejects.toMatchObject(
        { statusCode: 409 }
      );
      expect(prisma.order.updateMany).not.toHaveBeenCalled();
      expect(prisma.assetAvailability.updateMany).not.toHaveBeenCalled();
      expect(prisma.orderTimelineEvent.create).not.toHaveBeenCalled();
      expect(prisma.notification.create).not.toHaveBeenCalled();
    }
  );

  it('requires a cancellation reason for admin actions', async () => {
    prisma.order.findUnique.mockResolvedValue(createOrder());

    await expect(orderService.cancel(orderId, adminAuth)).rejects.toMatchObject({
      statusCode: 400,
      message: 'Cancellation reason is required for admin actions'
    });

    expect(prisma.order.updateMany).not.toHaveBeenCalled();
  });

  it('records the admin cancellation reason in timeline and notifications', async () => {
    const cancellationReason = 'Data transaksi perlu dikoreksi oleh admin.';
    prisma.order.findUnique.mockResolvedValueOnce(createOrder()).mockResolvedValueOnce(
      createOrder({
        status: ORDER_STATUSES.CANCELLED,
        cancelledAt: new Date('2026-07-01T02:00:00.000Z')
      })
    );
    prisma.order.updateMany.mockResolvedValue({ count: 1 });
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 1 });
    prisma.notification.create.mockResolvedValue({});
    prisma.orderTimelineEvent.create.mockResolvedValue({});

    await orderService.cancel(orderId, adminAuth, {
      reason: `  ${cancellationReason}  `
    });

    expect(prisma.orderTimelineEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorId: adminAuth.userId,
        message: expect.stringContaining(cancellationReason),
        metadata: {
          reason: 'ADMIN_CANCEL',
          cancellationReason,
          availabilityReleased: true
        }
      })
    });
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        message: expect.stringContaining(cancellationReason)
      })
    });
  });

  it('does not release availability or create side effects when cancellation loses a status race', async () => {
    prisma.order.findUnique.mockResolvedValue(createOrder());
    prisma.order.updateMany.mockResolvedValue({ count: 0 });

    await expect(orderService.cancel(orderId, buyerAuth)).rejects.toMatchObject({
      statusCode: 409,
      message:
        'Hanya pesanan yang belum dibayar dapat dibatalkan. Pesanan berbayar tidak dapat dibatalkan melalui alur ini.'
    });

    expect(prisma.assetAvailability.updateMany).not.toHaveBeenCalled();
    expect(prisma.orderTimelineEvent.create).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('rejects cancellation when order is already completed', async () => {
    prisma.order.findUnique.mockResolvedValue(
      createOrder({
        status: ORDER_STATUSES.COMPLETED
      })
    );

    await expect(
      orderService.cancel(orderId, adminAuth, {
        reason: 'Transaksi telah selesai dan tidak dapat dibatalkan.'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message:
        'Hanya pesanan yang belum dibayar dapat dibatalkan. Pesanan berbayar tidak dapat dibatalkan melalui alur ini.'
    });

    expect(prisma.order.updateMany).not.toHaveBeenCalled();
  });

  it('completes confirmed order', async () => {
    const completionNote = 'Layanan pengiriman selesai sesuai jadwal.';
    prisma.order.findUnique
      .mockResolvedValueOnce(
        createOrder({
          status: ORDER_STATUSES.CONFIRMED
        })
      )
      .mockResolvedValueOnce(createOrder({ status: ORDER_STATUSES.CONFIRMED }))
      .mockResolvedValueOnce(
        createOrder({
          status: ORDER_STATUSES.COMPLETED,
          completedAt: new Date('2026-07-01T03:00:00.000Z')
        })
      );
    prisma.order.updateMany.mockResolvedValue({ count: 1 });
    prisma.notification.create.mockResolvedValue({});
    prisma.orderTimelineEvent.create.mockResolvedValue({});

    const result = await orderService.complete(orderId, vendorAuth, { completionNote });

    expect(prisma.order.updateMany).toHaveBeenCalledWith({
      where: {
        id: orderId,
        status: ORDER_STATUSES.CONFIRMED
      },
      data: {
        status: ORDER_STATUSES.COMPLETED,
        completedAt: expect.any(Date)
      }
    });
    expect(result.status).toBe(ORDER_STATUSES.COMPLETED);
    expect(prisma.orderTimelineEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        targetType: 'AUCTION_ORDER',
        orderId,
        eventType: 'COMPLETED',
        fromStatus: ORDER_STATUSES.CONFIRMED,
        toStatus: ORDER_STATUSES.COMPLETED,
        message: expect.stringContaining(completionNote),
        metadata: {
          reason: 'SELLER_COMPLETION',
          completionNote
        }
      })
    });
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: vendorId,
        type: 'ORDER_COMPLETED',
        referenceId: orderId,
        message: expect.stringContaining(completionNote)
      })
    });
  });

  it('rejects seller completion before the scheduled end time', async () => {
    prisma.order.findUnique.mockResolvedValue(
      createOrder({
        status: ORDER_STATUSES.CONFIRMED,
        bookingEndAt: new Date('2099-07-01T03:00:00.000Z')
      })
    );

    await expect(
      orderService.complete(orderId, vendorAuth, {
        completionNote: 'Layanan pengiriman selesai sesuai jadwal.'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Auction order cannot be completed before the scheduled end time',
      errors: {
        field: 'bookingEndAt',
        completionAllowedAt: '2099-07-01T03:00:00.000Z'
      }
    });

    expect(prisma.order.updateMany).not.toHaveBeenCalled();
    expect(prisma.orderTimelineEvent.create).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('allows admin to complete an order before the scheduled end time', async () => {
    const completionNote = 'Penyelesaian administratif telah diverifikasi oleh admin.';
    prisma.order.findUnique
      .mockResolvedValueOnce(
        createOrder({
          status: ORDER_STATUSES.CONFIRMED,
          bookingEndAt: new Date('2099-07-01T03:00:00.000Z')
        })
      )
      .mockResolvedValueOnce(
        createOrder({ status: ORDER_STATUSES.CONFIRMED, bookingEndAt: new Date('2099-07-01T03:00:00.000Z') })
      )
      .mockResolvedValueOnce(
        createOrder({
          status: ORDER_STATUSES.COMPLETED,
          bookingEndAt: new Date('2099-07-01T03:00:00.000Z'),
          completedAt: new Date('2026-07-01T02:00:00.000Z')
        })
      );
    prisma.order.updateMany.mockResolvedValue({ count: 1 });
    prisma.notification.create.mockResolvedValue({});
    prisma.orderTimelineEvent.create.mockResolvedValue({});

    const result = await orderService.complete(orderId, adminAuth, { completionNote });

    expect(result.status).toBe(ORDER_STATUSES.COMPLETED);
    expect(prisma.orderTimelineEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        metadata: {
          reason: 'ADMIN_COMPLETION',
          completionNote
        }
      })
    });
  });

  it('rejects a confirmed order completion without a valid note', async () => {
    prisma.order.findUnique.mockResolvedValue(
      createOrder({
        status: ORDER_STATUSES.CONFIRMED
      })
    );

    await expect(orderService.complete(orderId, vendorAuth)).rejects.toMatchObject({
      statusCode: 400,
      message: 'Completion note must be between 10 and 1000 characters'
    });

    expect(prisma.order.updateMany).not.toHaveBeenCalled();
  });

  it('checks the locked schedule again instead of completing a concurrently moved order', async () => {
    prisma.order.findUnique
      .mockResolvedValueOnce(createOrder({ status: ORDER_STATUSES.CONFIRMED }))
      .mockResolvedValueOnce(
        createOrder({
          status: ORDER_STATUSES.CONFIRMED,
          bookingStartAt: new Date('2099-07-01T01:00:00Z'),
          bookingEndAt: new Date('2099-07-01T03:00:00Z')
        })
      );
    await expect(
      orderService.complete(orderId, adminAuth, { completionNote: 'Pelaksanaan diperiksa oleh Admin.' })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(prisma.$queryRaw).toHaveBeenCalled();
    expect(prisma.order.updateMany).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('rejects buyer completion even when the order is confirmed', async () => {
    prisma.order.findUnique.mockResolvedValue(
      createOrder({
        status: ORDER_STATUSES.CONFIRMED
      })
    );

    await expect(
      orderService.complete(orderId, buyerAuth, {
        completionNote: 'Layanan sudah diterima dengan baik.'
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Only the seller or admin can complete an order'
    });

    expect(prisma.order.updateMany).not.toHaveBeenCalled();
  });

  it('does not create completion side effects when the confirmed status was already consumed', async () => {
    prisma.order.findUnique.mockResolvedValue(
      createOrder({
        status: ORDER_STATUSES.CONFIRMED
      })
    );
    prisma.order.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      orderService.complete(orderId, vendorAuth, {
        completionNote: 'Layanan pengiriman selesai sesuai jadwal.'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Only confirmed orders can be completed'
    });

    expect(prisma.orderTimelineEvent.create).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('rejects completion when order is not confirmed', async () => {
    prisma.order.findUnique.mockResolvedValue(createOrder());

    await expect(orderService.complete(orderId, adminAuth)).rejects.toMatchObject({
      statusCode: 409,
      message: 'Only confirmed orders can be completed'
    });

    expect(prisma.order.updateMany).not.toHaveBeenCalled();
  });
});
