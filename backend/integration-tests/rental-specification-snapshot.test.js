const crypto = require('crypto');

const prisma = require('../src/config/prisma');
const { assignFixtureRoles } = require('./support/fixture-roles');
const ROLES = require('../src/constants/roles');
const rentalService = require('../src/modules/rentals/rental.service');

const fixture = {
  buyerId: crypto.randomUUID(),
  sellerId: crypto.randomUUID(),
  categoryId: crypto.randomUUID(),
  attributeTypeId: crypto.randomUUID(),
  categoryAttributeId: crypto.randomUUID(),
  assetId: crypto.randomUUID(),
  listingAttributeValueId: crypto.randomUUID(),
  availabilityId: crypto.randomUUID()
};

const buyerAuth = {
  userId: fixture.buyerId,
  roles: [ROLES.BUYER]
};

const buyer = {
  id: fixture.buyerId,
  roles: [ROLES.BUYER],
  verificationStatus: 'VERIFIED'
};

async function seedFixture() {
  const startAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const endAt = new Date(startAt.getTime() + 4 * 60 * 60 * 1000);

  await prisma.user.createMany({
    data: [
      {
        id: fixture.buyerId,
        name: 'Rental Snapshot Buyer',
        email: `rental-snapshot-buyer-${fixture.buyerId}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      },
      {
        id: fixture.sellerId,
        name: 'Rental Snapshot Seller',
        email: `rental-snapshot-seller-${fixture.sellerId}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      }
    ]
  });
  await assignFixtureRoles(prisma, [
    [fixture.buyerId, 'BUYER'],
    [fixture.sellerId, 'VENDOR']
  ]);

  await prisma.category.create({
    data: {
      id: fixture.categoryId,
      name: 'Integration Venue',
      slug: `integration-venue-${fixture.categoryId}`,
      durationUnit: 'hour',
      status: 'ACTIVE'
    }
  });

  await prisma.attributeType.create({
    data: {
      id: fixture.attributeTypeId,
      code: `INTEGRATION_NUMBER_${fixture.attributeTypeId}`,
      name: 'Integration Number',
      valueType: 'NUMBER',
      isActive: true
    }
  });

  await prisma.categoryAttribute.create({
    data: {
      id: fixture.categoryAttributeId,
      categoryId: fixture.categoryId,
      attributeTypeId: fixture.attributeTypeId,
      label: 'Kapasitas tamu',
      isRequired: true,
      isFilterable: true,
      validation: {
        min: 1,
        max: 200
      },
      sortOrder: 10
    }
  });

  await prisma.asset.create({
    data: {
      id: fixture.assetId,
      ownerId: fixture.sellerId,
      categoryId: fixture.categoryId,
      name: 'Integration Meeting Room',
      description: 'Meeting room used to verify immutable rental specifications.',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Jakarta',
      serviceArea: 'Jabodetabek'
    }
  });

  await prisma.listingAttributeValue.create({
    data: {
      id: fixture.listingAttributeValueId,
      assetId: fixture.assetId,
      categoryAttributeId: fixture.categoryAttributeId,
      value: 75,
      normalizedNumber: 75
    }
  });

  await prisma.assetAvailability.create({
    data: {
      id: fixture.availabilityId,
      assetId: fixture.assetId,
      status: 'AVAILABLE',
      startAt,
      endAt,
      priceAmount: 725000,
      currency: 'IDR',
      notes: 'Includes room preparation'
    }
  });
}

async function cleanupFixture() {
  await prisma.rentalOrder.deleteMany({
    where: {
      assetId: fixture.assetId
    }
  });
  await prisma.assetAvailability.deleteMany({
    where: {
      id: fixture.availabilityId
    }
  });
  await prisma.listingAttributeValue.deleteMany({
    where: {
      id: fixture.listingAttributeValueId
    }
  });
  await prisma.asset.deleteMany({
    where: {
      id: fixture.assetId
    }
  });
  await prisma.categoryAttribute.deleteMany({
    where: {
      id: fixture.categoryAttributeId
    }
  });
  await prisma.category.deleteMany({
    where: {
      id: fixture.categoryId
    }
  });
  await prisma.attributeType.deleteMany({
    where: {
      id: fixture.attributeTypeId
    }
  });
  await prisma.user.deleteMany({
    where: {
      id: {
        in: [fixture.buyerId, fixture.sellerId]
      }
    }
  });
}

describe('PostgreSQL direct rental specification snapshot', () => {
  beforeAll(seedFixture);

  afterAll(async () => {
    await cleanupFixture();
    await prisma.$disconnect();
  });

  it('keeps listing attributes and schedule unchanged after their source records are edited', async () => {
    const createdRental = await rentalService.create(buyerAuth, buyer, {
      availabilityId: fixture.availabilityId,
      notes: 'Prepare the room before arrival'
    });
    const originalSnapshot = createdRental.specificationSnapshot;

    expect(originalSnapshot).toMatchObject({
      version: 1,
      listing: {
        id: fixture.assetId,
        name: 'Integration Meeting Room',
        category: {
          id: fixture.categoryId,
          name: 'Integration Venue',
          durationUnit: 'hour'
        },
        attributes: [
          {
            categoryAttributeId: fixture.categoryAttributeId,
            label: 'Kapasitas tamu',
            isActive: true,
            validation: {
              min: 1,
              max: 200
            },
            value: 75
          }
        ]
      },
      request: null,
      availability: {
        id: fixture.availabilityId,
        assetId: fixture.assetId,
        priceAmount: 725000,
        currency: 'IDR',
        notes: 'Includes room preparation'
      }
    });

    await prisma.categoryAttribute.update({
      where: {
        id: fixture.categoryAttributeId
      },
      data: {
        label: 'Kapasitas sudah diubah',
        isActive: false
      }
    });
    await prisma.listingAttributeValue.update({
      where: {
        id: fixture.listingAttributeValueId
      },
      data: {
        value: 150,
        normalizedNumber: 150
      }
    });
    await prisma.assetAvailability.update({
      where: {
        id: fixture.availabilityId
      },
      data: {
        priceAmount: 999999,
        notes: 'Changed after booking'
      }
    });

    const reloadedRental = await rentalService.getById(createdRental.id, buyerAuth);

    expect(reloadedRental.specificationSnapshot).toEqual(originalSnapshot);
    expect(reloadedRental.specificationSnapshot.listing.attributes[0]).toMatchObject({
      label: 'Kapasitas tamu',
      isActive: true,
      value: 75
    });
    expect(reloadedRental.specificationSnapshot.availability).toMatchObject({
      priceAmount: 725000,
      notes: 'Includes room preparation'
    });

    await expect(
      prisma.rentalOrder.update({
        where: {
          id: createdRental.id
        },
        data: {
          specificationSnapshot: {
            version: 999
          }
        }
      })
    ).rejects.toThrow('specification_snapshot is immutable once created');
  });
});
