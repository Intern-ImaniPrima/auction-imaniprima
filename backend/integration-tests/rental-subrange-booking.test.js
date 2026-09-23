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
const ROLES = require('../src/constants/roles');
const rentalService = require('../src/modules/rentals/rental.service');

const fixture = {
  sellerId: crypto.randomUUID(),
  buyerIds: [crypto.randomUUID(), crypto.randomUUID()],
  categoryId: crypto.randomUUID(),
  assetId: crypto.randomUUID(),
  availabilityId: crypto.randomUUID()
};

const sourceStartAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
const sourceEndAt = new Date(sourceStartAt.getTime() + 10 * 60 * 60 * 1000);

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
    verificationStatus: 'VERIFIED'
  };
}

async function cleanupFixture() {
  const rentalOrders = await prisma.rentalOrder.findMany({
    where: {
      assetId: fixture.assetId
    },
    select: {
      id: true
    }
  });
  const rentalOrderIds = rentalOrders.map((rental) => rental.id);

  await prisma.notification.deleteMany({
    where: {
      userId: {
        in: [fixture.sellerId, ...fixture.buyerIds]
      }
    }
  });
  await prisma.orderTimelineEvent.deleteMany({
    where: {
      rentalOrderId: {
        in: rentalOrderIds
      }
    }
  });
  await prisma.payment.deleteMany({
    where: {
      rentalOrderId: {
        in: rentalOrderIds
      }
    }
  });
  await prisma.rentalOrder.deleteMany({
    where: {
      id: {
        in: rentalOrderIds
      }
    }
  });
  await prisma.asset.deleteMany({
    where: {
      id: fixture.assetId
    }
  });
  await prisma.category.deleteMany({
    where: {
      id: fixture.categoryId
    }
  });
  await prisma.user.deleteMany({
    where: {
      id: {
        in: [fixture.sellerId, ...fixture.buyerIds]
      }
    }
  });
}

describe('PostgreSQL rental subrange booking', () => {
  beforeAll(async () => {
    await cleanupFixture();

    await prisma.user.createMany({
      data: [
        {
          id: fixture.sellerId,
          name: 'Subrange Integration Seller',
          email: `subrange-seller-${fixture.sellerId}@example.test`,
          passwordHash: 'integration-test-only',
          verificationStatus: 'VERIFIED',
          status: 'ACTIVE'
        },
        ...fixture.buyerIds.map((id, index) => ({
          id,
          name: `Subrange Integration Buyer ${index + 1}`,
          email: `subrange-buyer-${id}@example.test`,
          passwordHash: 'integration-test-only',
          verificationStatus: 'VERIFIED',
          status: 'ACTIVE'
        }))
      ]
    });
    await prisma.category.create({
      data: {
        id: fixture.categoryId,
        name: 'Hourly Subrange Integration',
        slug: `hourly-subrange-${fixture.categoryId}`,
        durationUnit: 'hour',
        status: 'ACTIVE'
      }
    });
    await prisma.asset.create({
      data: {
        id: fixture.assetId,
        ownerId: fixture.sellerId,
        categoryId: fixture.categoryId,
        name: 'Hourly Integration Listing',
        assetType: 'OTHER',
        status: 'ACTIVE',
        baseLocation: 'Integration Test'
      }
    });
    await prisma.assetAvailability.create({
      data: {
        id: fixture.availabilityId,
        assetId: fixture.assetId,
        status: 'AVAILABLE',
        startAt: sourceStartAt,
        endAt: sourceEndAt,
        priceAmount: 100000,
        currency: 'IDR',
        notes: 'Ten-hour source window'
      }
    });
  });

  afterAll(async () => {
    await cleanupFixture();
    await prisma.$disconnect();
  });

  it('splits the source window, snapshots pricing, and releases only the booked segment', async () => {
    const bookingStartAt = new Date(sourceStartAt.getTime() + 2.5 * 60 * 60 * 1000);
    const bookingEndAt = new Date(sourceStartAt.getTime() + 4 * 60 * 60 * 1000);

    const rental = await rentalService.create(buyerAuth(0), buyer(0), {
      availabilityId: fixture.availabilityId,
      startAt: bookingStartAt,
      endAt: bookingEndAt
    });
    const windowsAfterBooking = await prisma.assetAvailability.findMany({
      where: {
        assetId: fixture.assetId
      },
      orderBy: {
        startAt: 'asc'
      }
    });

    expect(rental).toMatchObject({
      availabilityId: fixture.availabilityId,
      bookingStartAt,
      bookingEndAt,
      unitPriceAmount: 100000,
      durationUnit: 'hour',
      billableUnits: 2,
      priceAmount: 200000
    });
    expect(rental.specificationSnapshot.availability).toMatchObject({
      id: fixture.availabilityId,
      startAt: bookingStartAt.toISOString(),
      endAt: bookingEndAt.toISOString()
    });
    await expect(
      prisma.rentalOrder.update({
        where: {
          id: rental.id
        },
        data: {
          priceAmount: 1
        }
      })
    ).rejects.toThrow('rental booking schedule and pricing snapshot is immutable once created');
    expect(
      windowsAfterBooking.map((window) => ({
        id: window.id,
        status: window.status,
        startAt: window.startAt,
        endAt: window.endAt
      }))
    ).toEqual([
      {
        id: expect.any(String),
        status: 'AVAILABLE',
        startAt: sourceStartAt,
        endAt: bookingStartAt
      },
      {
        id: fixture.availabilityId,
        status: 'RESERVED',
        startAt: bookingStartAt,
        endAt: bookingEndAt
      },
      {
        id: expect.any(String),
        status: 'AVAILABLE',
        startAt: bookingEndAt,
        endAt: sourceEndAt
      }
    ]);

    await rentalService.cancel(rental.id, buyerAuth(0), {
      reason: 'Jadwal penggunaan berubah setelah booking dibuat.'
    });

    expect(
      await prisma.assetAvailability.findUnique({
        where: {
          id: fixture.availabilityId
        }
      })
    ).toMatchObject({
      status: 'AVAILABLE',
      startAt: bookingStartAt,
      endAt: bookingEndAt
    });
  });

  it('allows only one concurrent reservation of the same released segment', async () => {
    const startAt = new Date(sourceStartAt.getTime() + 3 * 60 * 60 * 1000);
    const endAt = new Date(sourceStartAt.getTime() + 3.5 * 60 * 60 * 1000);

    const results = await Promise.allSettled([
      rentalService.create(buyerAuth(0), buyer(0), {
        availabilityId: fixture.availabilityId,
        startAt,
        endAt
      }),
      rentalService.create(buyerAuth(1), buyer(1), {
        availabilityId: fixture.availabilityId,
        startAt,
        endAt
      })
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason).toMatchObject({
      statusCode: 409,
      message: 'Availability is no longer available'
    });
    expect(
      await prisma.rentalOrder.count({
        where: {
          assetId: fixture.assetId,
          status: 'PENDING_PAYMENT'
        }
      })
    ).toBe(1);
  });
});
