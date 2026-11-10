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
const ROLES = require('../src/constants/roles');
const rentalService = require('../src/modules/rentals/rental.service');
const rentalCatalog = require('../src/modules/rentals/rental-catalog.service');
const availabilityService = require('../src/modules/availabilities/availability.service');

const fixture = {
  sellerId: crypto.randomUUID(),
  buyerIds: [crypto.randomUUID(), crypto.randomUUID()],
  categoryId: crypto.randomUUID(),
  dailyCategoryId: crypto.randomUUID(),
  assetId: crypto.randomUUID(),
  dailyAssetId: crypto.randomUUID(),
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
      assetId: { in: [fixture.assetId, fixture.dailyAssetId] }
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
      id: { in: [fixture.assetId, fixture.dailyAssetId] }
    }
  });
  await prisma.category.deleteMany({
    where: {
      id: { in: [fixture.categoryId, fixture.dailyCategoryId] }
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
    await assignFixtureRoles(prisma, [
      ...fixture.buyerIds.map((id) => [id, 'BUYER']),
      [fixture.sellerId, 'VENDOR']
    ]);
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

  it('splits supply, freezes booked dates, and restores identical free fragments on cancellation', async () => {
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
      startAt: sourceStartAt,
      endAt: sourceEndAt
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
      message: 'Jadwal ini baru saja dipesan atau diubah seller. Muat ulang kalender lalu pilih waktu lain.'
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

  it('enforces operating sessions and preserves their rule on unbooked fragments', async () => {
    const hours = {
      timeZone: 'Asia/Jakarta',
      daysOfWeek: [1, 2, 3, 4, 5],
      opensAt: '09:00',
      closesAt: '17:00'
    };
    const available = await availabilityService.create(
      fixture.assetId,
      { userId: fixture.sellerId, roles: [ROLES.VENDOR] },
      { id: fixture.sellerId, roles: [ROLES.VENDOR], verificationStatus: 'VERIFIED' },
      {
        startAt: new Date('2099-10-15T00:00:00Z'),
        endAt: new Date('2099-10-31T12:00:00Z'),
        priceAmount: 100000,
        operatingHours: hours
      }
    );
    for (const [startAt, endAt] of [
      ['2099-10-15T01:00:00Z', '2099-10-15T03:00:00Z'],
      ['2099-10-15T09:00:00Z', '2099-10-15T11:00:00Z'],
      ['2099-10-15T09:00:00Z', '2099-10-16T03:00:00Z'],
      ['2099-10-17T02:00:00Z', '2099-10-17T03:00:00Z']
    ]) {
      await expect(
        rentalService.create(buyerAuth(0), buyer(0), {
          availabilityId: available.id,
          startAt: new Date(startAt),
          endAt: new Date(endAt)
        })
      ).rejects.toMatchObject({ statusCode: 409 });
    }
    const rental = await rentalService.create(buyerAuth(0), buyer(0), {
      availabilityId: available.id,
      startAt: new Date('2099-10-15T02:15:00Z'),
      endAt: new Date('2099-10-15T04:15:00Z')
    });
    expect(rental.bookingStartAt).toEqual(new Date('2099-10-15T02:15:00Z'));
    const fragments = await prisma.assetAvailability.findMany({
      where: { assetId: fixture.assetId, startAt: { gte: new Date('2099-10-15T00:00:00Z') } }
    });
    expect(fragments).toHaveLength(3);
    for (const fragment of fragments) expect(fragment.operatingHours).toEqual(hours);
    const publicCalendar = await availabilityService.list(fixture.assetId, buyerAuth(1), {
      view: 'calendar',
      limit: 100
    });
    expect(publicCalendar.items.some((item) => item.status === 'RESERVED')).toBe(true);
    expect(publicCalendar.items.every((item) => !('notes' in item) && !('rentalOrders' in item))).toBe(true);
  });

  it('keeps an already-open quarterly window discoverable and charges only three selected days', async () => {
    const now = Date.now();
    const day = 24 * 60 * 60 * 1000;
    const startAt = new Date(now - day);
    const endAt = new Date(now + 90 * day);
    const bookingStartAt = new Date(now + 2 * day);
    const bookingEndAt = new Date(now + 5 * day);
    await prisma.category.create({
      data: {
        id: fixture.dailyCategoryId,
        name: 'Daily Rental Integration',
        slug: `daily-${fixture.dailyCategoryId}`,
        durationUnit: 'day',
        status: 'ACTIVE'
      }
    });
    await prisma.asset.create({
      data: {
        id: fixture.dailyAssetId,
        ownerId: fixture.sellerId,
        categoryId: fixture.dailyCategoryId,
        name: 'Quarterly Availability Integration',
        assetType: 'OTHER',
        status: 'ACTIVE',
        baseLocation: 'Integration Test'
      }
    });
    const available = await prisma.assetAvailability.create({
      data: {
        assetId: fixture.dailyAssetId,
        status: 'AVAILABLE',
        startAt,
        endAt,
        priceAmount: 2000000,
        currency: 'IDR'
      }
    });
    const catalog = await rentalCatalog.list(buyerAuth(0), {
      categoryId: fixture.dailyCategoryId,
      startFrom: bookingStartAt,
      startTo: bookingEndAt
    });
    expect(catalog.items.map((item) => item.asset.id)).toContain(fixture.dailyAssetId);
    const rental = await rentalService.create(buyerAuth(0), buyer(0), {
      availabilityId: available.id,
      startAt: bookingStartAt,
      endAt: bookingEndAt
    });
    expect(rental).toMatchObject({
      unitPriceAmount: 2000000,
      billableUnits: 3,
      priceAmount: 6000000,
      durationUnit: 'day',
      bookingStartAt,
      bookingEndAt
    });
    const windows = await prisma.assetAvailability.findMany({
      where: { assetId: fixture.dailyAssetId },
      orderBy: { startAt: 'asc' }
    });
    expect(windows).toMatchObject([
      { startAt, endAt: bookingStartAt, status: 'AVAILABLE', priceAmount: expect.anything() },
      { startAt: bookingStartAt, endAt: bookingEndAt, status: 'RESERVED' },
      { startAt: bookingEndAt, endAt, status: 'AVAILABLE' }
    ]);
    await expect(
      rentalService.create(buyerAuth(1), buyer(1), {
        availabilityId: rental.availabilityId,
        startAt: bookingStartAt,
        endAt: bookingEndAt
      })
    ).rejects.toMatchObject({ statusCode: 409 });

    await expect(
      rentalService.acknowledge(rental.id, {
        userId: fixture.sellerId,
        roles: [ROLES.VENDOR]
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    // This fixture starts after payment confirmation; payment is tested by its own suites.
    await prisma.rentalOrder.update({
      where: { id: rental.id },
      data: { status: 'CONFIRMED', confirmedAt: new Date() }
    });
    await expect(rentalService.acknowledge(rental.id, buyerAuth(0))).rejects.toMatchObject({
      statusCode: 403
    });
    const acknowledgements = await Promise.all([
      rentalService.acknowledge(
        rental.id,
        { userId: fixture.sellerId, roles: [ROLES.VENDOR] },
        { note: 'Operator siap di lokasi.' }
      ),
      rentalService.acknowledge(
        rental.id,
        { userId: fixture.sellerId, roles: [ROLES.VENDOR] },
        { note: 'Operator siap di lokasi.' }
      )
    ]);
    expect(
      acknowledgements.every(
        (item) => item.sellerAcknowledgedAt && item.priceAmount === 6000000 && item.status === 'CONFIRMED'
      )
    ).toBe(true);
    expect(
      await prisma.orderTimelineEvent.count({
        where: { rentalOrderId: rental.id, metadata: { path: ['reason'], equals: 'SELLER_ACKNOWLEDGED' } }
      })
    ).toBe(1);
    expect(
      await prisma.notification.count({ where: { referenceId: rental.id, type: 'RENTAL_ACKNOWLEDGED' } })
    ).toBe(2);
    const buyerView = await rentalService.getById(rental.id, buyerAuth(0));
    expect(buyerView.sellerAcknowledgementNote).toBe('Operator siap di lokasi.');
  });
});
