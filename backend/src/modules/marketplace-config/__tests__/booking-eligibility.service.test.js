jest.mock('../marketplace-config.service', () => ({ ensureConfig: jest.fn() }));
const config = require('../marketplace-config.service');
const {
  assertBookingActors,
  assertListingCommitment,
  publicListingWhere
} = require('../booking-eligibility.service');
const buyerId = '11111111-1111-4111-8111-111111111111';
const sellerId = '22222222-2222-4222-8222-222222222222';
let tx;
let users;
beforeEach(() => {
  users = [
    { id: buyerId, status: 'ACTIVE', verificationStatus: 'VERIFIED', roles: [{ role: { name: 'BUYER' } }] },
    { id: sellerId, status: 'ACTIVE', verificationStatus: 'VERIFIED', roles: [{ role: { name: 'VENDOR' } }] }
  ];
  config.ensureConfig.mockResolvedValue({
    sellerKybRequired: false,
    buyerKycRequired: false,
    buyerKycThresholdAmount: null,
    defaultCurrency: 'IDR'
  });
  tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    user: { findMany: jest.fn().mockImplementation(async () => users) }
  };
});
it('locks and re-reads both accounts at the transaction boundary', async () => {
  await assertBookingActors(tx, buyerId, sellerId, 5000000, 'IDR');
  expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  expect(tx.user.findMany).toHaveBeenCalledWith(
    expect.objectContaining({ where: { id: { in: [buyerId, sellerId] } } })
  );
});
it.each([1000000000000, Infinity, NaN])(
  'rejects out-of-range gross totals before any reservation or money movement: %s',
  async (total) => {
    await expect(assertBookingActors(tx, buyerId, sellerId, total, 'IDR')).rejects.toMatchObject({
      statusCode: 409
    });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  }
);
it.each([0, 1])('rejects suspended participant %s despite a previously valid login', async (index) => {
  users[index].status = 'SUSPENDED';
  await expect(assertBookingActors(tx, buyerId, sellerId, 100000, 'IDR')).rejects.toMatchObject({
    statusCode: 409
  });
});
it('rejects a missing account', async () => {
  users.pop();
  await expect(assertBookingActors(tx, buyerId, sellerId, 100000, 'IDR')).rejects.toMatchObject({
    statusCode: 409
  });
});
it('enforces inclusive KYC at the current threshold', async () => {
  users[0].verificationStatus = 'UNVERIFIED';
  config.ensureConfig.mockResolvedValue({
    buyerKycRequired: false,
    buyerKycThresholdAmount: 5000000,
    defaultCurrency: 'IDR'
  });
  await expect(assertBookingActors(tx, buyerId, sellerId, 4999999, 'IDR')).resolves.toBeDefined();
  await expect(assertBookingActors(tx, buyerId, sellerId, 5000000, 'IDR')).rejects.toMatchObject({
    statusCode: 403
  });
});
it('enforces current seller KYB before reserving or debiting', async () => {
  users[1].verificationStatus = 'UNVERIFIED';
  config.ensureConfig.mockResolvedValue({
    sellerKybRequired: true,
    defaultCurrency: 'IDR',
    buyerKycThresholdAmount: null
  });
  await expect(assertBookingActors(tx, buyerId, sellerId, 100000, 'IDR')).rejects.toMatchObject({
    statusCode: 403
  });
});
it('excludes suspended, archived and KYB-ineligible supply consistently', () => {
  expect(publicListingWhere({ sellerKybRequired: true })).toEqual({
    status: 'ACTIVE',
    category: { is: { status: 'ACTIVE' } },
    owner: { is: { status: 'ACTIVE', verificationStatus: 'VERIFIED' } }
  });
});
it.each(['DRAFT', 'ARCHIVED', 'INVENTORY'])(
  'rejects non-public listing %s for direct booking',
  async (status) => {
    tx.$queryRaw.mockResolvedValue([{ status }]);
    await expect(assertListingCommitment(tx, buyerId)).rejects.toMatchObject({ statusCode: 409 });
  }
);
it('allows private inventory for reverse awards but not archived categories', async () => {
  tx.$queryRaw
    .mockResolvedValueOnce([{ status: 'INVENTORY', categoryId: sellerId }])
    .mockResolvedValueOnce([{ status: 'ARCHIVED' }]);
  await expect(assertListingCommitment(tx, buyerId, true)).rejects.toMatchObject({ statusCode: 409 });
});
