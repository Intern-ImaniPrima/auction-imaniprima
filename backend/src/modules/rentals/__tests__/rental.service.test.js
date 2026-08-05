jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  assetAvailability: {
    count: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  },
  rentalOrder: {
    count: jest.fn(),
    create: jest.fn(),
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

jest.mock('../../marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn()
}));

const prisma = require('../../../config/prisma');
const { ASSET_STATUSES, AVAILABILITY_STATUSES } = require('../../../constants/assets');
const { RENTAL_ORDER_STATUSES } = require('../../../constants/rentals');
const ROLES = require('../../../constants/roles');
const marketplaceConfigService = require('../../marketplace-config/marketplace-config.service');
const rentalService = require('../rental.service');

const buyerId = '11111111-1111-4111-8111-111111111111';
const vendorId = '22222222-2222-4222-8222-222222222222';
const adminId = '33333333-3333-4333-8333-333333333333';
const assetId = '44444444-4444-4444-8444-444444444444';
const availabilityId = '55555555-5555-4555-8555-555555555555';
const rentalId = '66666666-6666-4666-8666-666666666666';

const buyerAuth = {
  userId: buyerId,
  roles: [ROLES.BUYER]
};

const vendorAuth = {
  userId: vendorId,
  roles: [ROLES.VENDOR]
};

const adminAuth = {
  userId: adminId,
  roles: [ROLES.ADMIN]
};

function createUser(overrides = {}) {
  return {
    id: buyerId,
    roles: [ROLES.BUYER],
    verificationStatus: 'VERIFIED',
    ...overrides
  };
}

function createAsset(overrides = {}) {
  return {
    id: assetId,
    ownerId: vendorId,
    name: 'Document Courier Fleet',
    assetType: 'COURIER_SERVICE',
    status: ASSET_STATUSES.ACTIVE,
    baseLocation: 'Jakarta',
    serviceArea: 'Jabodetabek',
    categoryId: null,
    category: null,
    attributeValues: [],
    ...overrides
  };
}

function createAvailability(overrides = {}) {
  return {
    id: availabilityId,
    assetId,
    status: AVAILABILITY_STATUSES.AVAILABLE,
    startAt: new Date('2099-07-02T01:00:00.000Z'),
    endAt: new Date('2099-07-02T03:00:00.000Z'),
    priceAmount: 100000,
    currency: 'IDR',
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    asset: createAsset(),
    ...overrides
  };
}

function createRental(overrides = {}) {
  return {
    id: rentalId,
    buyerId,
    vendorId,
    assetId,
    availabilityId,
    priceAmount: 100000,
    currency: 'IDR',
    status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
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
      verificationStatus: 'VERIFIED'
    },
    vendor: {
      id: vendorId,
      name: 'Vendor User',
      email: 'vendor@example.com',
      verificationStatus: 'VERIFIED'
    },
    asset: createAsset(),
    availability: createAvailability({
      asset: undefined
    }),
    ...overrides
  };
}

function createTimelineEvent(overrides = {}) {
  return {
    id: '99999999-9999-4999-8999-999999999999',
    targetType: 'RENTAL_ORDER',
    orderId: null,
    rentalOrderId: rentalId,
    actorId: buyerId,
    eventType: 'CREATED',
    fromStatus: null,
    toStatus: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
    title: 'Rental order dibuat',
    message: 'Rental order dibuat dan menunggu pembayaran.',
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

describe('Rental service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: false,
      buyerKycThresholdAmount: null,
      defaultCurrency: 'IDR'
    });
    prisma.$transaction.mockImplementation(async (arg) => {
      if (typeof arg === 'function') {
        return arg(prisma);
      }

      return Promise.all(arg);
    });
  });

  it('creates rental and reserves availability', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue(createAvailability());
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 1 });
    prisma.rentalOrder.create.mockResolvedValue(createRental());

    const result = await rentalService.create(buyerAuth, createUser(), {
      availabilityId,
      notes: 'Need secure document pickup'
    });

    expect(prisma.assetAvailability.updateMany).toHaveBeenCalledWith({
      where: {
        id: availabilityId,
        status: AVAILABILITY_STATUSES.AVAILABLE,
        updatedAt: new Date('2026-07-01T00:00:00.000Z')
      },
      data: {
        status: AVAILABILITY_STATUSES.RESERVED
      }
    });
    expect(prisma.rentalOrder.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          buyerId,
          vendorId,
          assetId,
          availabilityId,
          priceAmount: 100000,
          currency: 'IDR',
          notes: 'Need secure document pickup',
          specificationSnapshot: expect.objectContaining({
            version: 1,
            listing: expect.objectContaining({
              id: assetId,
              name: 'Document Courier Fleet',
              attributes: []
            }),
            request: null,
            availability: expect.objectContaining({
              id: availabilityId,
              assetId,
              priceAmount: 100000,
              currency: 'IDR'
            })
          }),
          paymentExpiresAt: expect.any(Date)
        })
      })
    );
    expect(result.id).toBe(rentalId);
    expect(result.status).toBe(RENTAL_ORDER_STATUSES.PENDING_PAYMENT);
  });

  it('rejects an unverified buyer when rental price reaches the KYC threshold', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: false,
      buyerKycThresholdAmount: 100000,
      defaultCurrency: 'IDR'
    });
    prisma.assetAvailability.findUnique.mockResolvedValue(createAvailability());

    await expect(
      rentalService.create(
        buyerAuth,
        createUser({
          verificationStatus: 'UNVERIFIED'
        }),
        {
          availabilityId
        }
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Buyer account must be verified before continuing this transaction'
    });

    expect(prisma.assetAvailability.updateMany).not.toHaveBeenCalled();
    expect(prisma.rentalOrder.create).not.toHaveBeenCalled();
  });

  it('rejects rental when asset is not active', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue(
      createAvailability({
        asset: createAsset({
          status: ASSET_STATUSES.DRAFT
        })
      })
    );

    await expect(
      rentalService.create(buyerAuth, createUser(), {
        availabilityId
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Asset must be active before rental'
    });

    expect(prisma.rentalOrder.create).not.toHaveBeenCalled();
  });

  it('rejects rental for unavailable availability', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue(
      createAvailability({
        status: AVAILABILITY_STATUSES.RESERVED
      })
    );

    await expect(
      rentalService.create(buyerAuth, createUser(), {
        availabilityId
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Availability must be available before rental'
    });

    expect(prisma.rentalOrder.create).not.toHaveBeenCalled();
  });

  it('rejects rental when the availability has already started', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue(
      createAvailability({
        startAt: new Date('2020-07-02T01:00:00.000Z'),
        endAt: new Date('2020-07-02T03:00:00.000Z')
      })
    );

    await expect(
      rentalService.create(buyerAuth, createUser(), {
        availabilityId
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Availability must start in the future before rental'
    });

    expect(prisma.assetAvailability.updateMany).not.toHaveBeenCalled();
    expect(prisma.rentalOrder.create).not.toHaveBeenCalled();
  });

  it('rejects buyer renting their own asset', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue(
      createAvailability({
        asset: createAsset({
          ownerId: buyerId
        })
      })
    );

    await expect(
      rentalService.create(buyerAuth, createUser(), {
        availabilityId
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Buyer cannot rent their own asset'
    });

    expect(prisma.rentalOrder.create).not.toHaveBeenCalled();
  });

  it('lists rentals related to current user', async () => {
    prisma.rentalOrder.count.mockResolvedValue(1);
    prisma.rentalOrder.findMany.mockResolvedValue([createRental()]);

    const result = await rentalService.listMine(buyerAuth, {
      status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
      page: 1,
      limit: 20
    });

    expect(prisma.rentalOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            {
              buyerId
            },
            {
              vendorId: buyerId
            }
          ],
          status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT
        }
      })
    );
    expect(result.items).toHaveLength(1);
  });

  it('filters the admin rental list by status and related marketplace data', async () => {
    prisma.rentalOrder.count.mockResolvedValue(1);
    prisma.rentalOrder.findMany.mockResolvedValue([createRental()]);

    const result = await rentalService.list({
      status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
      search: 'Ruang Rapat',
      page: 2,
      limit: 10
    });

    expect(prisma.rentalOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
          OR: expect.arrayContaining([
            {
              buyer: {
                is: {
                  OR: [
                    { name: { contains: 'Ruang Rapat', mode: 'insensitive' } },
                    { email: { contains: 'Ruang Rapat', mode: 'insensitive' } }
                  ]
                }
              }
            },
            { asset: { is: { name: { contains: 'Ruang Rapat', mode: 'insensitive' } } } }
          ])
        },
        skip: 10,
        take: 10
      })
    );
    expect(result.meta).toEqual({ page: 2, limit: 10, total: 1, totalPages: 1 });
  });

  it('lists available slots excluding assets owned by the current user', async () => {
    prisma.assetAvailability.count.mockResolvedValue(1);
    prisma.assetAvailability.findMany.mockResolvedValue([createAvailability()]);

    const result = await rentalService.listAvailableSlots(buyerAuth, {
      assetType: 'COURIER_SERVICE',
      location: 'Jakarta',
      minPrice: 50000,
      maxPrice: 250000,
      page: 1,
      limit: 20
    });

    expect(prisma.assetAvailability.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: AVAILABILITY_STATUSES.AVAILABLE,
          startAt: {
            gte: expect.any(Date)
          },
          priceAmount: {
            not: null,
            gte: 50000,
            lte: 250000
          },
          asset: expect.objectContaining({
            status: ASSET_STATUSES.ACTIVE,
            ownerId: {
              not: buyerId
            },
            assetType: 'COURIER_SERVICE'
          })
        }),
        include: expect.objectContaining({
          asset: expect.any(Object)
        })
      })
    );
    expect(result.items).toHaveLength(1);
    expect(result.items[0].asset.name).toBe('Document Courier Fleet');
  });

  it('lists timeline for related rental users', async () => {
    prisma.rentalOrder.findUnique.mockResolvedValue(
      createRental({
        timeline: [createTimelineEvent()]
      })
    );

    const result = await rentalService.listTimeline(rentalId, vendorAuth);

    expect(prisma.rentalOrder.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: rentalId
        },
        include: expect.objectContaining({
          timeline: expect.any(Object)
        })
      })
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: '99999999-9999-4999-8999-999999999999',
      targetType: 'RENTAL_ORDER',
      rentalOrderId: rentalId,
      eventType: 'CREATED',
      actor: {
        id: buyerId,
        name: 'Buyer User'
      }
    });
  });

  it('rejects unrelated user from listing rental timeline', async () => {
    prisma.rentalOrder.findUnique.mockResolvedValue(
      createRental({
        timeline: [createTimelineEvent()]
      })
    );

    await expect(
      rentalService.listTimeline(rentalId, {
        userId: '99999999-9999-4999-8999-999999999998',
        roles: [ROLES.BUYER]
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Rental access is not allowed'
    });
  });

  it('cancels pending rental and releases availability', async () => {
    prisma.rentalOrder.findUnique.mockResolvedValueOnce(createRental()).mockResolvedValueOnce(
      createRental({
        status: RENTAL_ORDER_STATUSES.CANCELLED,
        cancelledAt: new Date('2026-07-01T01:00:00.000Z')
      })
    );
    prisma.rentalOrder.updateMany.mockResolvedValue({ count: 1 });
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 1 });
    prisma.notification.create.mockResolvedValue({});
    prisma.orderTimelineEvent.create.mockResolvedValue({});

    const result = await rentalService.cancel(rentalId, buyerAuth);

    expect(prisma.rentalOrder.updateMany).toHaveBeenCalledWith({
      where: {
        id: rentalId,
        status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT
      },
      data: {
        status: RENTAL_ORDER_STATUSES.CANCELLED,
        cancelledAt: expect.any(Date)
      }
    });
    expect(prisma.assetAvailability.updateMany).toHaveBeenCalledWith({
      where: {
        id: availabilityId,
        status: AVAILABILITY_STATUSES.RESERVED
      },
      data: {
        status: AVAILABILITY_STATUSES.AVAILABLE
      }
    });
    expect(result.status).toBe(RENTAL_ORDER_STATUSES.CANCELLED);
    expect(prisma.orderTimelineEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        targetType: 'RENTAL_ORDER',
        rentalOrderId: rentalId,
        eventType: 'CANCELLED',
        fromStatus: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
        toStatus: RENTAL_ORDER_STATUSES.CANCELLED,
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
        type: 'RENTAL_CANCELLED',
        referenceId: rentalId
      })
    });
  });

  it('requires a cancellation reason for admin rental actions', async () => {
    prisma.rentalOrder.findUnique.mockResolvedValue(createRental());

    await expect(rentalService.cancel(rentalId, adminAuth)).rejects.toMatchObject({
      statusCode: 400,
      message: 'Cancellation reason is required for admin actions'
    });

    expect(prisma.rentalOrder.updateMany).not.toHaveBeenCalled();
  });

  it('records the admin rental cancellation reason in timeline and notifications', async () => {
    const cancellationReason = 'Jadwal penyedia perlu diverifikasi ulang.';
    prisma.rentalOrder.findUnique.mockResolvedValueOnce(createRental()).mockResolvedValueOnce(
      createRental({
        status: RENTAL_ORDER_STATUSES.CANCELLED,
        cancelledAt: new Date('2026-07-01T01:00:00.000Z')
      })
    );
    prisma.rentalOrder.updateMany.mockResolvedValue({ count: 1 });
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 1 });
    prisma.notification.create.mockResolvedValue({});
    prisma.orderTimelineEvent.create.mockResolvedValue({});

    await rentalService.cancel(rentalId, adminAuth, {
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
    prisma.rentalOrder.findUnique.mockResolvedValue(createRental());
    prisma.rentalOrder.updateMany.mockResolvedValue({ count: 0 });

    await expect(rentalService.cancel(rentalId, buyerAuth)).rejects.toMatchObject({
      statusCode: 409,
      message: 'Only pending payment rentals can be cancelled'
    });

    expect(prisma.assetAvailability.updateMany).not.toHaveBeenCalled();
    expect(prisma.orderTimelineEvent.create).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('completes confirmed rental for the vendor side', async () => {
    const completionNote = 'Ruangan telah digunakan dan dikembalikan dengan baik.';
    prisma.rentalOrder.findUnique
      .mockResolvedValueOnce(
        createRental({
          status: RENTAL_ORDER_STATUSES.CONFIRMED
        })
      )
      .mockResolvedValueOnce(
        createRental({
          status: RENTAL_ORDER_STATUSES.COMPLETED,
          completedAt: new Date('2026-07-01T02:00:00.000Z')
        })
      );
    prisma.rentalOrder.updateMany.mockResolvedValue({ count: 1 });
    prisma.notification.create.mockResolvedValue({});
    prisma.orderTimelineEvent.create.mockResolvedValue({});

    const result = await rentalService.complete(rentalId, vendorAuth, { completionNote });

    expect(prisma.rentalOrder.updateMany).toHaveBeenCalledWith({
      where: {
        id: rentalId,
        status: RENTAL_ORDER_STATUSES.CONFIRMED
      },
      data: {
        status: RENTAL_ORDER_STATUSES.COMPLETED,
        completedAt: expect.any(Date)
      }
    });
    expect(result.status).toBe(RENTAL_ORDER_STATUSES.COMPLETED);
    expect(prisma.orderTimelineEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        targetType: 'RENTAL_ORDER',
        rentalOrderId: rentalId,
        eventType: 'COMPLETED',
        fromStatus: RENTAL_ORDER_STATUSES.CONFIRMED,
        toStatus: RENTAL_ORDER_STATUSES.COMPLETED,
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
        type: 'RENTAL_COMPLETED',
        referenceId: rentalId,
        message: expect.stringContaining(completionNote)
      })
    });
  });

  it('rejects a confirmed rental completion without a valid note', async () => {
    prisma.rentalOrder.findUnique.mockResolvedValue(
      createRental({
        status: RENTAL_ORDER_STATUSES.CONFIRMED
      })
    );

    await expect(rentalService.complete(rentalId, vendorAuth)).rejects.toMatchObject({
      statusCode: 400,
      message: 'Completion note must be between 10 and 1000 characters'
    });

    expect(prisma.rentalOrder.updateMany).not.toHaveBeenCalled();
  });

  it('rejects buyer completion even when the rental is confirmed', async () => {
    prisma.rentalOrder.findUnique.mockResolvedValue(
      createRental({
        status: RENTAL_ORDER_STATUSES.CONFIRMED
      })
    );

    await expect(
      rentalService.complete(rentalId, buyerAuth, {
        completionNote: 'Ruangan telah selesai digunakan.'
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Rental management is not allowed'
    });

    expect(prisma.rentalOrder.updateMany).not.toHaveBeenCalled();
  });

  it('does not create completion side effects when the confirmed status was already consumed', async () => {
    prisma.rentalOrder.findUnique.mockResolvedValue(
      createRental({
        status: RENTAL_ORDER_STATUSES.CONFIRMED
      })
    );
    prisma.rentalOrder.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      rentalService.complete(rentalId, vendorAuth, {
        completionNote: 'Ruangan telah digunakan dan dikembalikan dengan baik.'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Only confirmed rentals can be completed'
    });

    expect(prisma.orderTimelineEvent.create).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('rejects completion when rental is not confirmed', async () => {
    prisma.rentalOrder.findUnique.mockResolvedValue(createRental());

    await expect(rentalService.complete(rentalId, adminAuth)).rejects.toMatchObject({
      statusCode: 409,
      message: 'Only confirmed rentals can be completed'
    });

    expect(prisma.rentalOrder.updateMany).not.toHaveBeenCalled();
  });
});
