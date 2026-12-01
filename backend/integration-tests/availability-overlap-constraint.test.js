const crypto = require('crypto');

jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({
    sellerKybRequired: true,
    defaultCurrency: 'IDR'
  })
}));

const prisma = require('../src/config/prisma');
const { ASSET_STATUSES, AVAILABILITY_STATUSES } = require('../src/constants/assets');
const ROLES = require('../src/constants/roles');
const availabilityService = require('../src/modules/availabilities/availability.service');

const fixture = {
  sellerId: crypto.randomUUID(),
  assetId: crypto.randomUUID()
};

const sellerAuth = {
  userId: fixture.sellerId,
  roles: [ROLES.VENDOR]
};

const sellerUser = {
  id: fixture.sellerId,
  roles: [ROLES.VENDOR],
  verificationStatus: 'VERIFIED'
};

async function cleanupFixture() {
  await prisma.assetAvailability.deleteMany({
    where: {
      assetId: fixture.assetId
    }
  });
  await prisma.asset.deleteMany({
    where: {
      id: fixture.assetId
    }
  });
  await prisma.user.deleteMany({
    where: {
      id: fixture.sellerId
    }
  });
}

async function seedFixture() {
  await prisma.user.create({
    data: {
      id: fixture.sellerId,
      name: 'Overlap Constraint Seller',
      email: `overlap-constraint-${fixture.sellerId}@example.test`,
      passwordHash: 'integration-test-only',
      verificationStatus: 'VERIFIED',
      status: 'ACTIVE'
    }
  });
  await prisma.asset.create({
    data: {
      id: fixture.assetId,
      ownerId: fixture.sellerId,
      name: 'Overlap Constraint Asset',
      assetType: 'OTHER',
      status: ASSET_STATUSES.ACTIVE,
      baseLocation: 'Jakarta'
    }
  });
}

async function runAfterAllOverlapChecks(operations) {
  const originalFindFirst = prisma.assetAvailability.findFirst.bind(prisma.assetAvailability);
  let completedChecks = 0;
  let releaseChecks;
  const allChecksCompleted = new Promise((resolve) => {
    releaseChecks = resolve;
  });
  const findFirstSpy = jest.spyOn(prisma.assetAvailability, 'findFirst').mockImplementation(async (query) => {
    const result = await originalFindFirst(query);
    completedChecks += 1;

    if (completedChecks === operations.length) {
      releaseChecks();
    }

    await allChecksCompleted;
    return result;
  });

  try {
    return await Promise.allSettled(operations.map((operation) => operation()));
  } finally {
    findFirstSpy.mockRestore();
  }
}

describe('PostgreSQL availability overlap constraint', () => {
  beforeEach(async () => {
    await cleanupFixture();
    await seedFixture();
  });

  afterEach(async () => {
    await cleanupFixture();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('allows adjacent half-open availability schedules', async () => {
    const first = await availabilityService.create(fixture.assetId, sellerAuth, sellerUser, {
      startAt: new Date('2031-01-01T08:00:00.000Z'),
      endAt: new Date('2031-01-01T10:00:00.000Z'),
      priceAmount: 100000,
      currency: 'IDR'
    });
    const second = await availabilityService.create(fixture.assetId, sellerAuth, sellerUser, {
      startAt: new Date('2031-01-01T10:00:00.000Z'),
      endAt: new Date('2031-01-01T12:00:00.000Z'),
      priceAmount: 100000,
      currency: 'IDR'
    });

    expect(first.endAt).toEqual(second.startAt);
    expect(
      await prisma.assetAvailability.count({
        where: {
          assetId: fixture.assetId
        }
      })
    ).toBe(2);
  });

  it('accepts only one of two concurrently created overlapping schedules', async () => {
    const payload = {
      startAt: new Date('2031-01-02T08:00:00.000Z'),
      endAt: new Date('2031-01-02T10:00:00.000Z'),
      priceAmount: 100000,
      currency: 'IDR'
    };
    const results = await runAfterAllOverlapChecks([
      () => availabilityService.create(fixture.assetId, sellerAuth, sellerUser, payload),
      () => availabilityService.create(fixture.assetId, sellerAuth, sellerUser, payload)
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({
      statusCode: 409
    });
    expect([
      'Availability overlaps with an existing schedule',
      'Availability is being processed by another request. Please retry'
    ]).toContain(rejected[0].reason.message);
    expect(
      await prisma.assetAvailability.count({
        where: {
          assetId: fixture.assetId,
          status: AVAILABILITY_STATUSES.AVAILABLE
        }
      })
    ).toBe(1);
  });

  it('rejects manual revival of cancelled schedules and retains the database overlap guard', async () => {
    const availabilityIds = [crypto.randomUUID(), crypto.randomUUID()];

    await prisma.assetAvailability.createMany({
      data: availabilityIds.map((id) => ({
        id,
        assetId: fixture.assetId,
        status: AVAILABILITY_STATUSES.CANCELLED,
        startAt: new Date('2031-01-03T08:00:00.000Z'),
        endAt: new Date('2031-01-03T10:00:00.000Z'),
        priceAmount: 100000,
        currency: 'IDR'
      }))
    });

    const results = await runAfterAllOverlapChecks(
      availabilityIds.map(
        (availabilityId) => () =>
          availabilityService.update(fixture.assetId, availabilityId, sellerAuth, sellerUser, {
            status: AVAILABILITY_STATUSES.AVAILABLE
          })
      )
    );
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    const availabilities = await prisma.assetAvailability.findMany({
      where: {
        id: {
          in: availabilityIds
        }
      }
    });

    expect(fulfilled).toHaveLength(0);
    expect(rejected).toHaveLength(2);
    expect(rejected[0].reason).toMatchObject({
      statusCode: 409
    });
    expect(
      availabilities.filter((availability) => availability.status === AVAILABILITY_STATUSES.AVAILABLE)
    ).toHaveLength(0);
    expect(
      availabilities.filter((availability) => availability.status === AVAILABILITY_STATUSES.CANCELLED)
    ).toHaveLength(2);
    const bypass = await Promise.allSettled(
      availabilityIds.map((id) =>
        prisma.assetAvailability.update({ where: { id }, data: { status: AVAILABILITY_STATUSES.AVAILABLE } })
      )
    );
    expect(bypass.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(bypass.filter((item) => item.status === 'rejected')).toHaveLength(1);
  });
});
