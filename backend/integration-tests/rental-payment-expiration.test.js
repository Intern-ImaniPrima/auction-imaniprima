const crypto = require('crypto');

jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({
    buyerKycRequired: false,
    buyerKycThresholdAmount: null,
    defaultCurrency: 'IDR',
    paymentSimulationMode: 'WALLET',
    sellerKybRequired: false
  })
}));

const prisma = require('../src/config/prisma');
const { assignFixtureRoles } = require('./support/fixture-roles');
const { PAYMENT_TARGET_TYPES } = require('../src/constants/payments');
const ROLES = require('../src/constants/roles');
const paymentService = require('../src/modules/payments/payment.service');
const { expirePendingRentals } = require('../src/modules/rentals/rental-expiration.service');
const rentalService = require('../src/modules/rentals/rental.service');

const fixture = {
  sellerId: crypto.randomUUID(),
  buyerIds: [crypto.randomUUID(), crypto.randomUUID()],
  assetId: crypto.randomUUID(),
  availabilityId: crypto.randomUUID(),
  rentalIds: []
};

function buyerAuth(index) {
  return {
    userId: fixture.buyerIds[index],
    roles: [ROLES.BUYER]
  };
}

function buyer(index) {
  return {
    id: fixture.buyerIds[index],
    roles: [ROLES.BUYER],
    verificationStatus: 'UNVERIFIED'
  };
}

const sellerAuth = {
  userId: fixture.sellerId,
  roles: [ROLES.VENDOR]
};

async function createRental(index) {
  const rental = await rentalService.create(buyerAuth(index), buyer(index), {
    availabilityId: fixture.availabilityId
  });
  fixture.rentalIds.push(rental.id);
  return rental;
}

async function cleanupFixture() {
  const userIds = [fixture.sellerId, ...fixture.buyerIds];
  const rentalFilter = fixture.rentalIds.length > 0 ? { in: fixture.rentalIds } : { in: [] };

  await prisma.auditLog.deleteMany({
    where: {
      OR: [
        {
          actorId: {
            in: userIds
          }
        },
        {
          entityType: 'RentalOrder',
          entityId: rentalFilter
        }
      ]
    }
  });
  await prisma.idempotencyRecord.deleteMany({
    where: {
      userId: {
        in: userIds
      }
    }
  });
  await prisma.notification.deleteMany({
    where: {
      userId: {
        in: userIds
      }
    }
  });
  await prisma.walletTransaction.deleteMany({
    where: {
      userId: {
        in: userIds
      }
    }
  });
  await prisma.orderTimelineEvent.deleteMany({
    where: {
      rentalOrderId: rentalFilter
    }
  });
  await prisma.payment.deleteMany({
    where: {
      rentalOrderId: rentalFilter
    }
  });
  await prisma.rentalOrder.deleteMany({
    where: {
      id: rentalFilter
    }
  });
  await prisma.assetAvailability.deleteMany({
    where: {
      id: fixture.availabilityId
    }
  });
  await prisma.asset.deleteMany({
    where: {
      id: fixture.assetId
    }
  });
  await prisma.wallet.deleteMany({
    where: {
      userId: {
        in: userIds
      }
    }
  });
  await prisma.user.deleteMany({
    where: {
      id: {
        in: userIds
      }
    }
  });
}

describe('PostgreSQL rental payment expiration', () => {
  beforeAll(async () => {
    await cleanupFixture();

    await prisma.user.createMany({
      data: [
        {
          id: fixture.sellerId,
          name: 'Expiry Integration Seller',
          email: `expiry-seller-${fixture.sellerId}@example.test`,
          passwordHash: 'integration-test-only',
          verificationStatus: 'VERIFIED',
          status: 'ACTIVE'
        },
        ...fixture.buyerIds.map((id, index) => ({
          id,
          name: `Expiry Integration Buyer ${index + 1}`,
          email: `expiry-buyer-${id}@example.test`,
          passwordHash: 'integration-test-only',
          verificationStatus: 'UNVERIFIED',
          status: 'ACTIVE'
        }))
      ]
    });
    await assignFixtureRoles(prisma, [
      ...fixture.buyerIds.map((id) => [id, 'BUYER']),
      [fixture.sellerId, 'VENDOR']
    ]);

    await prisma.asset.create({
      data: {
        id: fixture.assetId,
        ownerId: fixture.sellerId,
        name: 'Expiry Integration Availability',
        assetType: 'OTHER',
        status: 'ACTIVE',
        baseLocation: 'Integration Test'
      }
    });

    const startAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await prisma.assetAvailability.create({
      data: {
        id: fixture.availabilityId,
        assetId: fixture.assetId,
        status: 'AVAILABLE',
        startAt,
        endAt: new Date(startAt.getTime() + 2 * 60 * 60 * 1000),
        priceAmount: 125000,
        currency: 'IDR'
      }
    });

    await prisma.wallet.create({
      data: {
        userId: fixture.buyerIds[0],
        balance: 500000,
        currency: 'IDR'
      }
    });
  });

  afterAll(async () => {
    await cleanupFixture();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.rentalOrder.updateMany({
      where: {
        availabilityId: fixture.availabilityId,
        status: {
          in: ['PENDING_PAYMENT', 'CONFIRMED']
        }
      },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date()
      }
    });
    await prisma.assetAvailability.update({
      where: {
        id: fixture.availabilityId
      },
      data: {
        status: 'AVAILABLE'
      }
    });
    await prisma.wallet.update({
      where: {
        userId: fixture.buyerIds[0]
      },
      data: {
        balance: 500000
      }
    });
  });

  it('expires an unpaid rental and makes its slot bookable again', async () => {
    const rental = await createRental(0);
    const now = new Date('2000-01-02T00:00:00.000Z');
    await prisma.rentalOrder.update({
      where: {
        id: rental.id
      },
      data: {
        paymentExpiresAt: new Date('2000-01-01T00:00:00.000Z')
      }
    });

    const result = await expirePendingRentals({
      now,
      batchSize: 10,
      rentalIds: [rental.id]
    });
    const expiredRental = await prisma.rentalOrder.findUnique({
      where: {
        id: rental.id
      }
    });
    const availability = await prisma.assetAvailability.findUnique({
      where: {
        id: fixture.availabilityId
      }
    });
    const timeline = await prisma.orderTimelineEvent.findFirst({
      where: {
        rentalOrderId: rental.id,
        eventType: 'CANCELLED'
      }
    });
    const auditLog = await prisma.auditLog.findFirst({
      where: {
        action: 'RENTAL_PAYMENT_EXPIRED',
        entityId: rental.id
      }
    });

    expect(result).toMatchObject({ expired: 1, failed: 0 });
    expect(expiredRental.status).toBe('CANCELLED');
    expect(availability.status).toBe('AVAILABLE');
    expect(timeline.metadata).toMatchObject({
      reason: 'PAYMENT_EXPIRED',
      availabilityReleased: true
    });
    expect(auditLog).not.toBeNull();
    expect(
      await prisma.notification.count({
        where: {
          referenceType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
          referenceId: rental.id
        }
      })
    ).toBe(2);

    const replacementRental = await createRental(1);
    expect(replacementRental.status).toBe('PENDING_PAYMENT');
    await rentalService.cancel(replacementRental.id, buyerAuth(1));
  });

  it('rejects payment after the persisted rental deadline', async () => {
    const rental = await createRental(0);
    const expiredAt = new Date('2000-01-01T00:00:00.000Z');
    await prisma.rentalOrder.update({
      where: {
        id: rental.id
      },
      data: {
        paymentExpiresAt: expiredAt
      }
    });

    await expect(
      paymentService.create(
        buyerAuth(0),
        buyer(0),
        {
          targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
          targetId: rental.id
        },
        crypto.randomUUID()
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Payment deadline has expired'
    });

    const wallet = await prisma.wallet.findUnique({
      where: {
        userId: fixture.buyerIds[0]
      }
    });
    expect(Number(wallet.balance)).toBe(500000);

    await expirePendingRentals({
      now: new Date('2000-01-02T00:00:00.000Z'),
      batchSize: 10,
      rentalIds: [rental.id]
    });
  });

  it('keeps wallet, payment, rental, and availability consistent when payment races expiration', async () => {
    const rental = await createRental(0);
    const schedulerNow = new Date(new Date(rental.paymentExpiresAt).getTime() + 1000);

    await Promise.allSettled([
      expirePendingRentals({ now: schedulerNow, batchSize: 10, rentalIds: [rental.id] }),
      paymentService.create(
        buyerAuth(0),
        buyer(0),
        {
          targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
          targetId: rental.id
        },
        crypto.randomUUID()
      )
    ]);

    const [persistedRental, payment, availability, wallet] = await Promise.all([
      prisma.rentalOrder.findUnique({ where: { id: rental.id } }),
      prisma.payment.findUnique({ where: { rentalOrderId: rental.id } }),
      prisma.assetAvailability.findUnique({ where: { id: fixture.availabilityId } }),
      prisma.wallet.findUnique({ where: { userId: fixture.buyerIds[0] } })
    ]);

    if (persistedRental.status === 'CONFIRMED') {
      expect(payment).not.toBeNull();
      expect(availability.status).toBe('RESERVED');
      expect(Number(wallet.balance)).toBe(375000);
    } else {
      expect(persistedRental.status).toBe('CANCELLED');
      expect(payment).toBeNull();
      expect(availability.status).toBe('AVAILABLE');
      expect(Number(wallet.balance)).toBe(500000);
    }
  });

  it('keeps manual cancellation and wallet payment atomic during a race', async () => {
    const rental = await createRental(0);

    const results = await Promise.allSettled([
      rentalService.cancel(rental.id, buyerAuth(0)),
      paymentService.create(
        buyerAuth(0),
        buyer(0),
        {
          targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
          targetId: rental.id
        },
        crypto.randomUUID()
      )
    ]);

    const [persistedRental, payment, availability, wallet, terminalTimeline, notifications] =
      await Promise.all([
        prisma.rentalOrder.findUnique({ where: { id: rental.id } }),
        prisma.payment.findUnique({ where: { rentalOrderId: rental.id } }),
        prisma.assetAvailability.findUnique({ where: { id: fixture.availabilityId } }),
        prisma.wallet.findUnique({ where: { userId: fixture.buyerIds[0] } }),
        prisma.orderTimelineEvent.findMany({
          where: {
            rentalOrderId: rental.id,
            eventType: {
              in: ['CANCELLED', 'PAYMENT_SUCCEEDED']
            }
          }
        }),
        prisma.notification.findMany({
          where: {
            referenceId: rental.id,
            type: {
              in: ['RENTAL_CANCELLED', 'PAYMENT_SUCCEEDED']
            }
          }
        })
      ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(terminalTimeline).toHaveLength(1);
    expect(notifications).toHaveLength(2);

    if (persistedRental.status === 'CONFIRMED') {
      expect(payment).not.toBeNull();
      expect(availability.status).toBe('RESERVED');
      expect(Number(wallet.balance)).toBe(375000);
      expect(terminalTimeline[0].eventType).toBe('PAYMENT_SUCCEEDED');
    } else {
      expect(persistedRental.status).toBe('CANCELLED');
      expect(payment).toBeNull();
      expect(availability.status).toBe('AVAILABLE');
      expect(Number(wallet.balance)).toBe(500000);
      expect(terminalTimeline[0]).toMatchObject({
        eventType: 'CANCELLED',
        metadata: {
          reason: 'MANUAL_CANCEL',
          availabilityReleased: true
        }
      });
    }
  });

  it('creates cancellation side effects only once when manual requests race', async () => {
    const rental = await createRental(0);

    const results = await Promise.allSettled([
      rentalService.cancel(rental.id, buyerAuth(0)),
      rentalService.cancel(rental.id, buyerAuth(0))
    ]);

    const [persistedRental, availability, timelineCount, notificationCount] = await Promise.all([
      prisma.rentalOrder.findUnique({ where: { id: rental.id } }),
      prisma.assetAvailability.findUnique({ where: { id: fixture.availabilityId } }),
      prisma.orderTimelineEvent.count({
        where: {
          rentalOrderId: rental.id,
          eventType: 'CANCELLED'
        }
      }),
      prisma.notification.count({
        where: {
          referenceType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
          referenceId: rental.id,
          type: 'RENTAL_CANCELLED'
        }
      })
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(persistedRental.status).toBe('CANCELLED');
    expect(availability.status).toBe('AVAILABLE');
    expect(timelineCount).toBe(1);
    expect(notificationCount).toBe(2);
  });

  it('confirms a rental through simulated payment', async () => {
    const rental = await createRental(0);
    expect(rental.status).toBe('PENDING_PAYMENT');

    await paymentService.create(
      buyerAuth(0),
      buyer(0),
      {
        targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
        targetId: rental.id
      },
      crypto.randomUUID()
    );

    const [persistedRental, payment, availability, wallet, paymentTimeline] = await Promise.all([
      prisma.rentalOrder.findUnique({ where: { id: rental.id } }),
      prisma.payment.findUnique({ where: { rentalOrderId: rental.id } }),
      prisma.assetAvailability.findUnique({ where: { id: fixture.availabilityId } }),
      prisma.wallet.findUnique({ where: { userId: fixture.buyerIds[0] } }),
      prisma.orderTimelineEvent.findFirst({
        where: {
          rentalOrderId: rental.id,
          eventType: 'PAYMENT_SUCCEEDED'
        }
      })
    ]);

    expect(persistedRental.status).toBe('CONFIRMED');
    expect(persistedRental.confirmedAt).not.toBeNull();
    expect(payment.status).toBe('SUCCEEDED');
    expect(payment.receiptNumber).toMatch(/^SIM-\d{8}-[A-F0-9]{12}$/);
    expect(payment.receiptSnapshot).toEqual(
      expect.objectContaining({
        version: 1,
        receiptNumber: payment.receiptNumber,
        payment: expect.objectContaining({
          id: payment.id,
          status: 'SUCCEEDED',
          simulationMode: 'WALLET',
          amount: 125000,
          currency: 'IDR'
        }),
        transaction: expect.objectContaining({
          targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
          targetId: rental.id,
          orderType: 'DIRECT_RENTAL',
          title: 'Expiry Integration Availability'
        }),
        parties: {
          buyer: expect.objectContaining({
            id: fixture.buyerIds[0],
            name: 'Expiry Integration Buyer 1'
          }),
          seller: expect.objectContaining({
            id: fixture.sellerId,
            name: 'Expiry Integration Seller'
          })
        }
      })
    );
    expect(JSON.stringify(payment.receiptSnapshot)).not.toMatch(/"walletId"|"balance"/i);
    expect(availability.status).toBe('RESERVED');
    expect(Number(wallet.balance)).toBe(375000);
    expect(paymentTimeline).not.toBeNull();

    await expect(
      paymentService.getReceipt(PAYMENT_TARGET_TYPES.RENTAL_ORDER, rental.id, sellerAuth)
    ).resolves.toEqual(payment.receiptSnapshot);

    await expect(
      prisma.payment.update({
        where: {
          id: payment.id
        },
        data: {
          receiptSnapshot: {
            ...payment.receiptSnapshot,
            receiptNumber: 'SIM-TAMPERED'
          }
        }
      })
    ).rejects.toThrow('payment receipt is immutable once created');
  });

  it('rejects paid cancellation and preserves payment, reservation and receipt', async () => {
    const rental = await createRental(0);
    await paymentService.create(
      buyerAuth(0),
      buyer(0),
      {
        targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
        targetId: rental.id
      },
      crypto.randomUUID()
    );

    await expect(
      rentalService.cancel(rental.id, buyerAuth(0), {
        reason: 'Kebutuhan penggunaan aset dibatalkan setelah pembayaran.'
      })
    ).rejects.toMatchObject({ statusCode: 409 });

    const [persistedRental, payment, availability, wallet, cancellationTimeline, notifications] =
      await Promise.all([
        prisma.rentalOrder.findUnique({ where: { id: rental.id } }),
        prisma.payment.findUnique({ where: { rentalOrderId: rental.id } }),
        prisma.assetAvailability.findUnique({ where: { id: fixture.availabilityId } }),
        prisma.wallet.findUnique({ where: { userId: fixture.buyerIds[0] } }),
        prisma.orderTimelineEvent.findFirst({
          where: {
            rentalOrderId: rental.id,
            eventType: 'CANCELLED'
          }
        }),
        prisma.notification.findMany({
          where: {
            referenceType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
            referenceId: rental.id,
            type: 'RENTAL_CANCELLED'
          }
        })
      ]);

    expect(persistedRental).toMatchObject({
      status: 'CONFIRMED',
      confirmedAt: expect.any(Date),
      cancelledAt: null
    });
    expect(payment).toMatchObject({
      status: 'SUCCEEDED',
      receiptNumber: expect.stringMatching(/^SIM-/)
    });
    expect(availability.status).toBe('RESERVED');
    expect(Number(wallet.balance)).toBe(375000);
    expect(cancellationTimeline).toBeNull();
    expect(notifications).toHaveLength(0);
    await expect(
      paymentService.getReceipt(PAYMENT_TARGET_TYPES.RENTAL_ORDER, rental.id, sellerAuth)
    ).resolves.toEqual(payment.receiptSnapshot);
  });

  it('completes a confirmed rental only once when requests race', async () => {
    const rental = await createRental(0);
    await paymentService.create(
      buyerAuth(0),
      buyer(0),
      {
        targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
        targetId: rental.id
      },
      crypto.randomUUID()
    );
    jest.useFakeTimers({
      now: new Date(rental.bookingEndAt).getTime() + 1000,
      doNotFake: ['nextTick', 'setImmediate']
    });

    let results;
    try {
      results = await Promise.allSettled([
        rentalService.complete(rental.id, sellerAuth, {
          completionNote: 'Ruangan telah digunakan dan dikembalikan dengan baik.'
        }),
        rentalService.complete(rental.id, sellerAuth, {
          completionNote: 'Ruangan telah digunakan dan dikembalikan dengan baik.'
        })
      ]);
    } finally {
      jest.useRealTimers();
    }

    const [persistedRental, availability, wallet, timelineCount, notificationCount] = await Promise.all([
      prisma.rentalOrder.findUnique({ where: { id: rental.id } }),
      prisma.assetAvailability.findUnique({ where: { id: fixture.availabilityId } }),
      prisma.wallet.findUnique({ where: { userId: fixture.buyerIds[0] } }),
      prisma.orderTimelineEvent.count({
        where: {
          rentalOrderId: rental.id,
          eventType: 'COMPLETED'
        }
      }),
      prisma.notification.count({
        where: {
          referenceType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
          referenceId: rental.id,
          type: 'RENTAL_COMPLETED'
        }
      })
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(persistedRental.status).toBe('COMPLETED');
    expect(availability.status).toBe('RESERVED');
    expect(Number(wallet.balance)).toBe(375000);
    expect(timelineCount).toBe(1);
    expect(notificationCount).toBe(2);
  });
});
