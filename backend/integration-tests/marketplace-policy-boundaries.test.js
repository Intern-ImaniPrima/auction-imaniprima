const { randomUUID } = require('node:crypto');

jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn()
}));
const prisma = require('../src/config/prisma');
const { assignFixtureRoles } = require('./support/fixture-roles');
const configService = require('../src/modules/marketplace-config/marketplace-config.service');
const rentalService = require('../src/modules/rentals/rental.service');
const availabilityService = require('../src/modules/availabilities/availability.service');
const policy = require('../src/modules/marketplace-config/marketplace-policy.service');
const categories = require('../src/modules/categories/category.service');

const ids = {
  buyer: randomUUID(),
  seller: randomUUID(),
  category: randomUUID(),
  asset: randomUUID(),
  config: randomUUID()
};
const types = { select: randomUUID(), location: randomUUID() };
const buyerAuth = { userId: ids.buyer, roles: ['BUYER'] };
const sellerAuth = { userId: ids.seller, roles: ['VENDOR'] };
let day = 1;

async function identity(id, role) {
  return { ...(await prisma.user.findUniqueOrThrow({ where: { id } })), roles: [role] };
}

async function supply(amount) {
  const startAt = new Date(Date.UTC(2099, 0, day++, 2));
  const endAt = new Date(startAt.getTime() + 3600000);
  return prisma.assetAvailability.create({
    data: { assetId: ids.asset, startAt, endAt, status: 'AVAILABLE', priceAmount: amount, currency: 'IDR' }
  });
}

describe('PostgreSQL marketplace policy boundaries with isolated configuration', () => {
  beforeAll(async () => {
    await prisma.marketplaceConfig.create({
      data: {
        id: ids.config,
        buyerKycRequired: false,
        buyerKycThresholdAmount: 5000000,
        sellerKybRequired: true
      }
    });
    // Only this test's policy reader points at its own row; install configuration is never overwritten.
    configService.ensureConfig.mockImplementation(() =>
      prisma.marketplaceConfig.findUniqueOrThrow({ where: { id: ids.config } })
    );
    await prisma.user.createMany({
      data: [ids.buyer, ids.seller].map((id) => ({
        id,
        name: 'Policy boundary fixture',
        email: `${id}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'UNVERIFIED'
      }))
    });
    await assignFixtureRoles(prisma, [
      [ids.buyer, 'BUYER'],
      [ids.seller, 'VENDOR']
    ]);
    await prisma.user.update({ where: { id: ids.seller }, data: { verificationStatus: 'VERIFIED' } });
    await prisma.category.create({
      data: {
        id: ids.category,
        name: 'Policy resource',
        slug: `policy-${ids.category}`,
        durationUnit: 'hour',
        status: 'ACTIVE'
      }
    });
    await prisma.asset.create({
      data: {
        id: ids.asset,
        ownerId: ids.seller,
        categoryId: ids.category,
        name: 'Policy fixture',
        assetType: 'OTHER',
        baseLocation: 'Jakarta',
        status: 'ACTIVE'
      }
    });
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { userId: { in: [ids.buyer, ids.seller] } } });
    await prisma.orderTimelineEvent.deleteMany({ where: { rentalOrder: { assetId: ids.asset } } });
    await prisma.rentalOrder.deleteMany({ where: { assetId: ids.asset } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: [ids.buyer, ids.seller] } } });
    await prisma.asset.deleteMany({ where: { id: ids.asset } });
    await prisma.category.deleteMany({ where: { id: ids.category } });
    await prisma.attributeType.deleteMany({ where: { id: { in: Object.values(types) } } });
    await prisma.user.deleteMany({ where: { id: { in: [ids.buyer, ids.seller] } } });
    await prisma.marketplaceConfig.deleteMany({ where: { id: ids.config } });
    await prisma.$disconnect();
  });

  it.each([4999999, 5000000, 5000001])(
    'enforces the current inclusive KYC threshold at amount %i without reserving rejected requests',
    async (amount) => {
      const slot = await supply(amount);
      const booking = rentalService.create(buyerAuth, await identity(ids.buyer, 'BUYER'), {
        availabilityId: slot.id,
        startAt: slot.startAt,
        endAt: slot.endAt
      });
      if (amount < 5000000) expect((await booking).status).toBe('PENDING_PAYMENT');
      else {
        await expect(booking).rejects.toMatchObject({ statusCode: 403 });
        expect((await prisma.assetAvailability.findUniqueOrThrow({ where: { id: slot.id } })).status).toBe(
          'AVAILABLE'
        );
      }
    }
  );

  it('requires all Buyers when the global toggle is enabled and permits verified Buyers', async () => {
    await prisma.marketplaceConfig.update({ where: { id: ids.config }, data: { buyerKycRequired: true } });
    const slot = await supply(1000);
    await expect(
      rentalService.create(buyerAuth, await identity(ids.buyer, 'BUYER'), {
        availabilityId: slot.id,
        startAt: slot.startAt,
        endAt: slot.endAt
      })
    ).rejects.toMatchObject({ statusCode: 403 });
    await prisma.user.update({ where: { id: ids.buyer }, data: { verificationStatus: 'VERIFIED' } });
    expect(
      (
        await rentalService.create(buyerAuth, await identity(ids.buyer, 'BUYER'), {
          availabilityId: slot.id,
          startAt: slot.startAt,
          endAt: slot.endAt
        })
      ).status
    ).toBe('PENDING_PAYMENT');
  });

  it('enforces Seller KYB and allows supply when that install requirement is disabled', async () => {
    await prisma.user.update({ where: { id: ids.seller }, data: { verificationStatus: 'UNVERIFIED' } });
    const startAt = new Date('2099-03-01T02:00:00Z');
    const payload = { startAt, endAt: new Date('2099-03-01T03:00:00Z'), priceAmount: 1000, currency: 'IDR' };
    await expect(
      availabilityService.create(ids.asset, sellerAuth, await identity(ids.seller, 'VENDOR'), payload)
    ).rejects.toMatchObject({ statusCode: 403 });
    await prisma.marketplaceConfig.update({
      where: { id: ids.config },
      data: { sellerKybRequired: false, listingApprovalRequired: false }
    });
    expect(
      (await availabilityService.create(ids.asset, sellerAuth, await identity(ids.seller, 'VENDOR'), payload))
        .status
    ).toBe('AVAILABLE');
    expect(policy.resolveListingSubmissionStatus(await configService.ensureConfig())).toBe('ACTIVE');
    await prisma.marketplaceConfig.update({
      where: { id: ids.config },
      data: { listingApprovalRequired: true }
    });
    expect(policy.resolveListingSubmissionStatus(await configService.ensureConfig())).toBe(
      'PENDING_APPROVAL'
    );
  });

  it('persists Admin option labels and distinct location sources without changing option codes', async () => {
    await prisma.attributeType.createMany({
      data: [
        {
          id: types.select,
          code: `QA_SELECT_${types.select}`,
          name: 'QA choice',
          valueType: 'SINGLE_SELECT'
        },
        { id: types.location, code: `QA_LOCATION_${types.location}`, name: 'QA area', valueType: 'LOCATION' }
      ]
    });
    const adminAuth = { userId: ids.seller, roles: ['ADMIN'] };
    const choice = await categories.createAttribute(ids.category, adminAuth, {
      attributeTypeId: types.select,
      label: 'Jenis layanan',
      options: { values: ['A', 'B'], labels: { A: 'Layanan utama', B: 'Layanan tambahan' } }
    });
    const area = await categories.createAttribute(ids.category, adminAuth, {
      attributeTypeId: types.location,
      label: 'Area utama',
      options: { addressSource: 'PRIMARY_AREA' }
    });
    const coverage = await categories.createAttribute(ids.category, adminAuth, {
      attributeTypeId: types.location,
      label: 'Cakupan',
      options: { addressSource: 'MANUAL' }
    });
    expect((await prisma.categoryAttribute.findUniqueOrThrow({ where: { id: choice.id } })).options).toEqual({
      values: ['A', 'B'],
      labels: { A: 'Layanan utama', B: 'Layanan tambahan' }
    });
    expect(area.options.addressSource).toBe('PRIMARY_AREA');
    expect(coverage.options.addressSource).toBe('MANUAL');
    await expect(
      categories.updateAttribute(ids.category, choice.id, adminAuth, {
        options: { values: ['A', 'B'], labels: { C: 'Bukan pilihan' } }
      })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(
      (await prisma.categoryAttribute.findUniqueOrThrow({ where: { id: choice.id } })).options.values
    ).toEqual(['A', 'B']);
  });
});
