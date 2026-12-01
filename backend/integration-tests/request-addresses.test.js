const { randomUUID } = require('node:crypto');
jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({ defaultCurrency: 'IDR' })
}));
const prisma = require('../src/config/prisma');
const requests = require('../src/modules/service-requests/service-request.service');
const { assertFixtureDatabase } = require('./support/fixture-roles');
const userId = randomUUID();
const auth = { userId, roles: ['BUYER'] };
const user = { id: userId, roles: ['BUYER'], verificationStatus: 'VERIFIED' };
const address = {
  provinceCode: '31',
  regencyCode: '31.71',
  districtCode: '31.71.01',
  villageCode: '31.71.01.1001',
  street: 'Jalan Medan Merdeka 12'
};
describe('Reverse request structured origin and destination persistence', () => {
  beforeAll(async () => {
    assertFixtureDatabase();
    await prisma.user.create({
      data: {
        id: userId,
        name: 'Address request fixture',
        email: `request-address-${userId}@example.test`,
        passwordHash: 'fixture-only',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED'
      }
    });
    const directory = {
      provinces: [{ code: '31', name: 'DKI Jakarta' }],
      'regencies/31': [{ code: '31.71', name: 'Jakarta Pusat' }],
      'districts/31.71': [{ code: '31.71.01', name: 'Gambir' }],
      'villages/31.71.01': [{ code: '31.71.01.1001', name: 'Gambir' }]
    };
    jest.spyOn(global, 'fetch').mockImplementation(async (url) => ({
      ok: true,
      json: async () => ({
        data: directory[String(url).replace('https://wilayah.id/api/', '').replace('.json', '')]
      })
    }));
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await prisma.serviceRequest.deleteMany({ where: { buyerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });
  it('stores canonical destination including street and preserves it on metadata edits', async () => {
    const created = await requests.create(auth, user, {
      requestType: 'OTHER',
      title: 'Address request fixture',
      address,
      destinationAddress: { ...address, street: 'Jalan Merdeka tujuan 27' },
      startAt: new Date('2099-11-20T02:00:00Z'),
      endAt: new Date('2099-11-20T05:00:00Z'),
      currency: 'IDR',
      status: 'DRAFT'
    });
    const saved = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: created.id } });
    expect(saved.metadata.address).toMatchObject({ ...address, province: 'DKI Jakarta' });
    expect(saved.metadata.destinationAddress).toMatchObject({
      street: 'Jalan Merdeka tujuan 27',
      village: 'Gambir'
    });
    expect(created.destinationLocation).toBe('Gambir, Gambir, Jakarta Pusat');
    await requests.update(created.id, auth, user, { metadata: { note: 'preserve locations' } });
    expect(
      (await prisma.serviceRequest.findUniqueOrThrow({ where: { id: created.id } })).metadata
        .destinationAddress.street
    ).toBe('Jalan Merdeka tujuan 27');
    await requests.update(created.id, auth, user, { destinationAddress: null });
    const cleared = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: created.id } });
    expect(cleared.metadata).not.toHaveProperty('destinationAddress');
    expect(cleared.destinationLocation).toBeNull();
    expect(cleared.metadata.address.street).toBe(address.street);
  });
});
