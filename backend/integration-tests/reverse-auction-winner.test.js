const crypto = require('crypto');

const prisma = require('../src/config/prisma');
const { assignFixtureRoles } = require('./support/fixture-roles');
const { AVAILABILITY_STATUSES } = require('../src/constants/assets');
const { AUCTION_STATUSES, AUCTION_TYPES } = require('../src/constants/auctions');
const { BID_STATUSES } = require('../src/constants/bids');
const { NOTIFICATION_TYPES } = require('../src/constants/notifications');
const { ORDER_STATUSES, ORDER_TYPES } = require('../src/constants/orders');
const ROLES = require('../src/constants/roles');
const { SERVICE_REQUEST_STATUSES } = require('../src/constants/service-requests');
const auctionService = require('../src/modules/auctions/auction.service');
const orderService = require('../src/modules/orders/order.service');
const serviceRequestService = require('../src/modules/service-requests/service-request.service');
const { waitForBlockedTableQuery } = require('./support/postgres-lock');

const fixtures = [];

function createFixture(label) {
  const fixture = {
    label,
    buyerId: crypto.randomUUID(),
    sellerIds: [crypto.randomUUID(), crypto.randomUUID()],
    assetIds: [crypto.randomUUID(), crypto.randomUUID()],
    availabilityIds: [crypto.randomUUID(), crypto.randomUUID()],
    serviceRequestId: crypto.randomUUID(),
    auctionId: crypto.randomUUID(),
    bidIds: [crypto.randomUUID(), crypto.randomUUID()],
    categoryId: crypto.randomUUID()
  };

  fixtures.push(fixture);
  return fixture;
}

function buyerAuth(fixture) {
  return {
    userId: fixture.buyerId,
    roles: [ROLES.BUYER]
  };
}

async function seedFixture(fixture) {
  const requestedStartAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const requestedEndAt = new Date(requestedStartAt.getTime() + 2 * 60 * 60 * 1000);
  const auctionStartAt = new Date(Date.now() - 60 * 60 * 1000);
  const auctionEndAt = new Date(Date.now() - 10 * 60 * 1000);

  await prisma.user.createMany({
    data: [
      {
        id: fixture.buyerId,
        name: `Integration Buyer ${fixture.label}`,
        email: `reverse-buyer-${fixture.buyerId}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      },
      ...fixture.sellerIds.map((id, index) => ({
        id,
        name: `Integration Seller ${fixture.label} ${index + 1}`,
        email: `reverse-seller-${id}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      }))
    ]
  });
  await assignFixtureRoles(prisma, [
    [fixture.buyerId, 'BUYER'],
    ...fixture.sellerIds.map((id) => [id, 'VENDOR'])
  ]);
  await prisma.category.create({
    data: {
      id: fixture.categoryId,
      slug: fixture.categoryId,
      name: 'Winner selection category',
      durationUnit: 'hour',
      status: 'ACTIVE'
    }
  });

  await prisma.asset.createMany({
    data: fixture.assetIds.map((id, index) => ({
      id,
      ownerId: fixture.sellerIds[index],
      categoryId: fixture.categoryId,
      name: `Integration Service Asset ${fixture.label} ${index + 1}`,
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Integration Test'
    }))
  });

  await prisma.assetAvailability.createMany({
    data: fixture.availabilityIds.map((id, index) => ({
      id,
      assetId: fixture.assetIds[index],
      status: 'AVAILABLE',
      startAt: new Date(requestedStartAt.getTime() - 60 * 60 * 1000),
      endAt: new Date(requestedEndAt.getTime() + 60 * 60 * 1000),
      priceAmount: index === 0 ? 300000 : 350000,
      currency: 'IDR'
    }))
  });

  await prisma.serviceRequest.create({
    data: {
      id: fixture.serviceRequestId,
      buyerId: fixture.buyerId,
      categoryId: fixture.categoryId,
      requestType: 'OTHER',
      title: `Integration Reverse Auction Request ${fixture.label}`,
      startAt: requestedStartAt,
      endAt: requestedEndAt,
      maxBudget: 500000,
      currency: 'IDR',
      status: 'ON_AUCTION',
      openedAt: new Date()
    }
  });

  await prisma.auction.create({
    data: {
      id: fixture.auctionId,
      creatorId: fixture.buyerId,
      serviceRequestId: fixture.serviceRequestId,
      title: `Integration Reverse Auction ${fixture.label}`,
      auctionType: AUCTION_TYPES.REVERSE,
      status: AUCTION_STATUSES.OPEN,
      startAt: auctionStartAt,
      endAt: auctionEndAt,
      startingPrice: 500000,
      bidStepAmount: 10000,
      currency: 'IDR',
      publishedAt: auctionStartAt
    }
  });

  await prisma.bid.createMany({
    data: fixture.bidIds.map((id, index) => ({
      id,
      auctionId: fixture.auctionId,
      bidderId: fixture.sellerIds[index],
      assetId: fixture.assetIds[index],
      amount: index === 0 ? 300000 : 350000,
      currency: 'IDR',
      status: BID_STATUSES.ACTIVE
    }))
  });
}

async function cleanupFixture(fixture) {
  const userIds = [fixture.buyerId, ...fixture.sellerIds];

  await prisma.notification.deleteMany({
    where: {
      userId: {
        in: userIds
      }
    }
  });
  await prisma.orderTimelineEvent.deleteMany({
    where: {
      order: {
        auctionId: fixture.auctionId
      }
    }
  });
  await prisma.payment.deleteMany({
    where: {
      order: {
        auctionId: fixture.auctionId
      }
    }
  });
  await prisma.order.deleteMany({
    where: {
      auctionId: fixture.auctionId
    }
  });
  await prisma.bid.deleteMany({
    where: {
      auctionId: fixture.auctionId
    }
  });
  await prisma.auction.deleteMany({
    where: {
      id: fixture.auctionId
    }
  });
  await prisma.assetAvailability.deleteMany({
    where: {
      id: {
        in: fixture.availabilityIds
      }
    }
  });
  await prisma.serviceRequest.deleteMany({
    where: {
      id: fixture.serviceRequestId
    }
  });
  await prisma.asset.deleteMany({
    where: {
      id: {
        in: fixture.assetIds
      }
    }
  });
  await prisma.category.deleteMany({ where: { id: fixture.categoryId } });
  await prisma.user.deleteMany({
    where: {
      id: {
        in: userIds
      }
    }
  });
}

describe('PostgreSQL reverse auction winner selection', () => {
  afterAll(async () => {
    for (const fixture of fixtures) {
      await cleanupFixture(fixture);
    }

    await prisma.$disconnect();
  });

  it('persists the selected bid and releases its slot when the confirmed order is cancelled', async () => {
    const fixture = createFixture('explicit-selection');
    await seedFixture(fixture);

    const auction = await auctionService.selectWinner(
      fixture.auctionId,
      buyerAuth(fixture),
      fixture.bidIds[1]
    );
    const order = await prisma.order.findFirst({
      where: {
        auctionId: fixture.auctionId
      }
    });
    const reservedWindows = await prisma.assetAvailability.findMany({
      where: {
        assetId: fixture.assetIds[1]
      },
      orderBy: {
        startAt: 'asc'
      }
    });
    const bids = await prisma.bid.findMany({
      where: {
        auctionId: fixture.auctionId
      },
      orderBy: {
        amount: 'asc'
      }
    });
    const winnerNotifications = await prisma.notification.findMany({
      where: {
        userId: {
          in: [fixture.buyerId, fixture.sellerIds[1]]
        },
        type: NOTIFICATION_TYPES.AUCTION_WINNER_SELECTED,
        referenceType: order.orderType,
        referenceId: order.id
      },
      include: {
        outboxEvent: true
      }
    });

    expect(auction.status).toBe(AUCTION_STATUSES.CLOSED);
    expect(order).toMatchObject({
      orderType: ORDER_TYPES.REVERSE_AUCTION,
      winningBidId: fixture.bidIds[1],
      buyerId: fixture.buyerId,
      vendorId: fixture.sellerIds[1],
      assetId: fixture.assetIds[1],
      availabilityId: fixture.availabilityIds[1],
      bookingStartAt: expect.any(Date),
      bookingEndAt: expect.any(Date),
      durationUnit: 'auction',
      billableUnits: 1,
      status: ORDER_STATUSES.PENDING_PAYMENT
    });
    expect(Number(order.amount)).toBe(350000);
    expect(Number(order.unitPriceAmount)).toBe(350000);
    expect(order.paymentExpiresAt).toBeInstanceOf(Date);
    expect(order.specificationSnapshot).toMatchObject({
      version: 1,
      listing: {
        id: fixture.assetIds[1],
        name: `Integration Service Asset ${fixture.label} 2`,
        attributes: []
      },
      request: {
        id: fixture.serviceRequestId,
        title: `Integration Reverse Auction Request ${fixture.label}`,
        attributes: []
      },
      availability: {
        id: fixture.availabilityIds[1],
        assetId: fixture.assetIds[1],
        priceAmount: 350000,
        currency: 'IDR'
      }
    });
    expect(bids.map((bid) => bid.status)).toEqual([BID_STATUSES.REJECTED, BID_STATUSES.WINNING]);
    expect(winnerNotifications).toHaveLength(2);
    expect(new Set(winnerNotifications.map((notification) => notification.userId))).toEqual(
      new Set([fixture.buyerId, fixture.sellerIds[1]])
    );
    expect(winnerNotifications.every((notification) => notification.outboxEvent)).toBe(true);
    expect(
      await prisma.assetAvailability.findUnique({
        where: {
          id: fixture.availabilityIds[1]
        }
      })
    ).toMatchObject({
      status: 'RESERVED',
      startAt: order.bookingStartAt,
      endAt: order.bookingEndAt
    });
    expect(reservedWindows).toHaveLength(3);
    expect(reservedWindows.map((availability) => availability.status)).toEqual([
      AVAILABILITY_STATUSES.AVAILABLE,
      AVAILABILITY_STATUSES.RESERVED,
      AVAILABILITY_STATUSES.AVAILABLE
    ]);

    await expect(
      prisma.order.update({
        where: {
          id: order.id
        },
        data: {
          specificationSnapshot: {
            version: 999
          }
        }
      })
    ).rejects.toThrow('specification_snapshot is immutable once created');
    await expect(
      prisma.order.update({
        where: {
          id: order.id
        },
        data: {
          bookingEndAt: new Date(order.bookingEndAt.getTime() + 60 * 60 * 1000)
        }
      })
    ).rejects.toThrow('auction order schedule and pricing snapshot is immutable once created');
    expect(
      (
        await prisma.order.findUnique({
          where: {
            id: order.id
          }
        })
      ).specificationSnapshot
    ).toEqual(order.specificationSnapshot);

    await prisma.order.update({
      where: {
        id: order.id
      },
      data: {
        status: ORDER_STATUSES.CONFIRMED,
        confirmedAt: new Date()
      }
    });

    await expect(
      orderService.cancel(order.id, buyerAuth(fixture), {
        reason: 'Kebutuhan layanan dibatalkan setelah konfirmasi.'
      })
    ).rejects.toMatchObject({ statusCode: 409 });

    const [cancelledOrder, releasedAvailability, releasedWindows, cancellationTimeline] = await Promise.all([
      prisma.order.findUnique({
        where: {
          id: order.id
        }
      }),
      prisma.assetAvailability.findUnique({
        where: {
          id: fixture.availabilityIds[1]
        }
      }),
      prisma.assetAvailability.findMany({
        where: {
          assetId: fixture.assetIds[1]
        }
      }),
      prisma.orderTimelineEvent.findFirst({
        where: {
          orderId: order.id,
          eventType: 'CANCELLED'
        }
      })
    ]);

    expect(cancelledOrder).toMatchObject({
      status: ORDER_STATUSES.CONFIRMED,
      confirmedAt: expect.any(Date),
      cancelledAt: null
    });
    expect(releasedAvailability).toMatchObject({ status: AVAILABILITY_STATUSES.RESERVED });
    expect(
      releasedWindows.filter((availability) => availability.status === AVAILABILITY_STATUSES.RESERVED)
    ).toHaveLength(1);
    expect(cancellationTimeline).toBeNull();
  });

  it('cancels an active job request, its reverse auction, and every open bid atomically', async () => {
    const fixture = createFixture('request-cancellation');
    await seedFixture(fixture);

    const result = await serviceRequestService.cancel(fixture.serviceRequestId, buyerAuth(fixture));
    const [serviceRequest, auction, bids, availabilities, orderCount] = await Promise.all([
      prisma.serviceRequest.findUnique({ where: { id: fixture.serviceRequestId } }),
      prisma.auction.findUnique({ where: { id: fixture.auctionId } }),
      prisma.bid.findMany({ where: { auctionId: fixture.auctionId } }),
      prisma.assetAvailability.findMany({
        where: {
          id: {
            in: fixture.availabilityIds
          }
        }
      }),
      prisma.order.count({ where: { auctionId: fixture.auctionId } })
    ]);

    expect(result.status).toBe(SERVICE_REQUEST_STATUSES.CANCELLED);
    expect(serviceRequest).toMatchObject({
      status: SERVICE_REQUEST_STATUSES.CANCELLED,
      cancelledAt: expect.any(Date)
    });
    expect(auction).toMatchObject({
      status: AUCTION_STATUSES.CANCELLED,
      cancelledAt: expect.any(Date)
    });
    expect(bids.every((bid) => bid.status === BID_STATUSES.REJECTED)).toBe(true);
    expect(
      availabilities.every((availability) => availability.status === AVAILABILITY_STATUSES.AVAILABLE)
    ).toBe(true);
    expect(orderCount).toBe(0);
  });

  it('serializes job-request cancellation against winner selection', async () => {
    const fixture = createFixture('cancel-winner-race');
    await seedFixture(fixture);

    const results = await Promise.allSettled([
      serviceRequestService.cancel(fixture.serviceRequestId, buyerAuth(fixture)),
      auctionService.selectWinner(fixture.auctionId, buyerAuth(fixture), fixture.bidIds[0])
    ]);
    const [serviceRequest, auction, bids, availabilities, orders] = await Promise.all([
      prisma.serviceRequest.findUnique({ where: { id: fixture.serviceRequestId } }),
      prisma.auction.findUnique({ where: { id: fixture.auctionId } }),
      prisma.bid.findMany({ where: { auctionId: fixture.auctionId } }),
      prisma.assetAvailability.findMany({
        where: {
          id: {
            in: fixture.availabilityIds
          }
        }
      }),
      prisma.order.findMany({ where: { auctionId: fixture.auctionId } })
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);

    if (serviceRequest.status === SERVICE_REQUEST_STATUSES.CANCELLED) {
      expect(auction.status).toBe(AUCTION_STATUSES.CANCELLED);
      expect(orders).toHaveLength(0);
      expect(bids.every((bid) => bid.status === BID_STATUSES.REJECTED)).toBe(true);
      expect(
        availabilities.every((availability) => availability.status === AVAILABILITY_STATUSES.AVAILABLE)
      ).toBe(true);
    } else {
      expect(serviceRequest.status).toBe(SERVICE_REQUEST_STATUSES.CLOSED);
      expect(auction.status).toBe(AUCTION_STATUSES.CLOSED);
      expect(orders).toHaveLength(1);
      expect(bids.filter((bid) => bid.status === BID_STATUSES.WINNING)).toHaveLength(1);
      expect(
        availabilities.filter((availability) => availability.status === AVAILABILITY_STATUSES.RESERVED)
      ).toHaveLength(1);
    }
  });

  it('rolls back winner selection when Seller blocks availability while selection waits for the listing lock', async () => {
    const fixture = createFixture('availability-version-race');
    await seedFixture(fixture);

    let markLockAcquired;
    let releaseSourceRow;
    const lockAcquired = new Promise((resolve) => {
      markLockAcquired = resolve;
    });
    const sourceRowRelease = new Promise((resolve) => {
      releaseSourceRow = resolve;
    });
    const sourceMutation = prisma.$transaction(async (tx) => {
      // Follow the service lock order; availability triggers also lock the parent listing.
      await tx.$queryRaw`SELECT id FROM assets WHERE id = CAST(${fixture.assetIds[1]} AS uuid) FOR UPDATE`;
      await tx.$queryRaw`
        SELECT "id"
        FROM "asset_availabilities"
        WHERE "id" = CAST(${fixture.availabilityIds[1]} AS uuid)
        FOR UPDATE
      `;
      markLockAcquired();
      await sourceRowRelease;
      await tx.assetAvailability.update({
        where: {
          id: fixture.availabilityIds[1]
        },
        data: {
          status: AVAILABILITY_STATUSES.BLOCKED,
          notes: 'Changed while winner selection was waiting'
        }
      });
    });

    await lockAcquired;
    const winnerSelection = auctionService.selectWinner(
      fixture.auctionId,
      buyerAuth(fixture),
      fixture.bidIds[1]
    );

    try {
      await waitForBlockedTableQuery(prisma, 'assets');
    } finally {
      releaseSourceRow();
    }

    await sourceMutation;
    await expect(winnerSelection).rejects.toMatchObject({
      statusCode: 409,
      message:
        'Jadwal penawaran tidak lagi tersedia. Pilih penawaran lain atau minta Seller memperbarui jadwal.'
    });

    const auction = await prisma.auction.findUnique({
      where: {
        id: fixture.auctionId
      }
    });
    const availability = await prisma.assetAvailability.findUnique({
      where: {
        id: fixture.availabilityIds[1]
      }
    });
    const bids = await prisma.bid.findMany({
      where: {
        auctionId: fixture.auctionId
      }
    });

    expect(auction.status).toBe(AUCTION_STATUSES.OPEN);
    expect(availability).toMatchObject({
      status: AVAILABILITY_STATUSES.BLOCKED,
      notes: 'Changed while winner selection was waiting'
    });
    expect(bids.every((bid) => bid.status === BID_STATUSES.ACTIVE)).toBe(true);
    expect(
      await prisma.order.count({
        where: {
          auctionId: fixture.auctionId
        }
      })
    ).toBe(0);
  });

  it('rolls back winner selection when the service request status changes', async () => {
    const fixture = createFixture('service-request-race');
    await seedFixture(fixture);

    let markLockAcquired;
    let releaseSourceRow;
    const lockAcquired = new Promise((resolve) => {
      markLockAcquired = resolve;
    });
    const sourceRowRelease = new Promise((resolve) => {
      releaseSourceRow = resolve;
    });
    const sourceMutation = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id"
        FROM "service_requests"
        WHERE "id" = CAST(${fixture.serviceRequestId} AS uuid)
        FOR UPDATE
      `;
      markLockAcquired();
      await sourceRowRelease;
      await tx.serviceRequest.update({
        where: {
          id: fixture.serviceRequestId
        },
        data: {
          status: SERVICE_REQUEST_STATUSES.CANCELLED,
          cancelledAt: new Date()
        }
      });
    });

    await lockAcquired;
    const winnerSelection = auctionService.selectWinner(
      fixture.auctionId,
      buyerAuth(fixture),
      fixture.bidIds[1]
    );

    try {
      await waitForBlockedTableQuery(prisma, 'service_requests');
    } finally {
      releaseSourceRow();
    }

    await sourceMutation;
    await expect(winnerSelection).rejects.toMatchObject({
      statusCode: 409,
      message: 'Service request is no longer available for winner selection'
    });

    const auction = await prisma.auction.findUnique({
      where: {
        id: fixture.auctionId
      }
    });
    const serviceRequest = await prisma.serviceRequest.findUnique({
      where: {
        id: fixture.serviceRequestId
      }
    });
    const availabilities = await prisma.assetAvailability.findMany({
      where: {
        id: {
          in: fixture.availabilityIds
        }
      }
    });
    const bids = await prisma.bid.findMany({
      where: {
        auctionId: fixture.auctionId
      }
    });

    expect(auction.status).toBe(AUCTION_STATUSES.OPEN);
    expect(serviceRequest.status).toBe(SERVICE_REQUEST_STATUSES.CANCELLED);
    expect(
      availabilities.every((availability) => availability.status === AVAILABILITY_STATUSES.AVAILABLE)
    ).toBe(true);
    expect(bids.every((bid) => bid.status === BID_STATUSES.ACTIVE)).toBe(true);
    expect(
      await prisma.order.count({
        where: {
          auctionId: fixture.auctionId
        }
      })
    ).toBe(0);
    expect(
      await prisma.notification.count({
        where: {
          referenceId: fixture.auctionId
        }
      })
    ).toBe(0);
  });

  it('creates only one order when two winner selections race', async () => {
    const fixture = createFixture('concurrent-selection');
    await seedFixture(fixture);

    const results = await Promise.allSettled([
      auctionService.selectWinner(fixture.auctionId, buyerAuth(fixture), fixture.bidIds[0]),
      auctionService.selectWinner(fixture.auctionId, buyerAuth(fixture), fixture.bidIds[1])
    ]);
    const orders = await prisma.order.findMany({
      where: {
        auctionId: fixture.auctionId
      }
    });
    const availabilities = await prisma.assetAvailability.findMany({
      where: {
        id: {
          in: fixture.availabilityIds
        }
      }
    });

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason).toMatchObject({
      statusCode: 409,
      message: 'Auction winner has already been selected'
    });
    expect(orders).toHaveLength(1);
    expect(availabilities.filter((availability) => availability.status === 'RESERVED')).toHaveLength(1);
    expect(availabilities.filter((availability) => availability.status === 'AVAILABLE')).toHaveLength(1);
  });
});
