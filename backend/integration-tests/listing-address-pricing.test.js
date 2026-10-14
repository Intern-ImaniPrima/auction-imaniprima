const { randomUUID } = require('node:crypto');
jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({ sellerKybRequired: true, defaultCurrency: 'IDR' })
}));
const prisma = require('../src/config/prisma');
const assets = require('../src/modules/assets/asset.service');
const availability = require('../src/modules/availabilities/availability.service');
const userId = randomUUID();
const auth = { userId, roles: ['VENDOR'] };
const user = { id: userId, roles: ['VENDOR'], verificationStatus: 'VERIFIED' };

describe('Listing structured address and base rate persistence', () => {
  beforeAll(async () => {
    const database = new URL(process.env.DATABASE_URL).pathname;
    if (database !== '/auction_imaniprima_integration')
      throw new Error('Dedicated integration database required');
    await prisma.user.create({
      data: {
        id: userId,
        name: 'Address Integration Fixture',
        email: `address-${userId}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      }
    });
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await prisma.assetAvailability.deleteMany({ where: { asset: { ownerId: userId } } });
    await prisma.asset.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });
  it('persists a validated address and pricing default and preserves previous availability prices', async () => {
    const values = {
      provinces: [{ code: '31', name: 'DKI Jakarta' }],
      'regencies/31': [{ code: '31.71', name: 'Jakarta Pusat' }],
      'districts/31.71': [{ code: '31.71.01', name: 'Gambir' }],
      'villages/31.71.01': [{ code: '31.71.01.1001', name: 'Gambir' }]
    };
    jest
      .spyOn(global, 'fetch')
      .mockImplementation(async (url) => ({
        ok: true,
        json: async () => ({ data: values[url.replace('https://wilayah.id/api/', '').replace('.json', '')] })
      }));
    const address = {
      provinceCode: '31',
      regencyCode: '31.71',
      districtCode: '31.71.01',
      villageCode: '31.71.01.1001',
      street: 'Jalan Contoh 12'
    };
    const asset = await assets.create(auth, user, {
      name: 'Address and Rate Fixture',
      assetType: 'OTHER',
      baseLocation: 'untrusted display',
      address,
      defaultPriceAmount: 150000
    });
    const saved = await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } });
    expect(saved.metadata.address).toMatchObject({ ...address, province: 'DKI Jakarta' });
    expect(asset.baseLocation).toBe('Gambir, Gambir, Jakarta Pusat');
    expect(asset.defaultPriceAmount).toBe(150000);
    const slot = await availability.create(asset.id, auth, user, {
      startAt: new Date('2099-08-01T00:00:00Z'),
      endAt: new Date('2099-08-10T00:00:00Z')
    });
    expect(slot.priceAmount).toBe(150000);
    const updated = await assets.update(asset.id, auth, user, { defaultPriceAmount: 175000 });
    expect(updated.defaultPriceAmount).toBe(175000);
    expect(
      Number((await prisma.assetAvailability.findUniqueOrThrow({ where: { id: slot.id } })).priceAmount)
    ).toBe(150000);
  });
});
