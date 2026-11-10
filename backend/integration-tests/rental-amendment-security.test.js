const { randomUUID } = require('node:crypto');
jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({
    sellerKybRequired: false,
    buyerKycRequired: false,
    buyerKycThresholdAmount: 5000000,
    defaultCurrency: 'IDR',
    paymentSimulationMode: 'WALLET'
  })
}));
const prisma = require('../src/config/prisma');
const { assertFixtureDatabase, assignFixtureRoles } = require('./support/fixture-roles');
const rentalService = require('../src/modules/rentals/rental.service');
const changeService = require('../src/modules/rentals/rental-change.service');
const walletService = require('../src/modules/wallets/wallet.service');
const paymentService = require('../src/modules/payments/payment.service');
const tracking = require('../src/modules/tracking/tracking.service');
const config = require('../src/modules/marketplace-config/marketplace-config.service');
const HOUR = 3600000;
let f, rental;
const auth = (name) => ({ userId: f[name], roles: [name === 'seller' ? 'VENDOR' : 'BUYER'] });
const user = (name) => ({
  id: f[name],
  roles: auth(name).roles,
  verificationStatus: name === 'buyer' ? 'UNVERIFIED' : 'VERIFIED'
});
const at = (hours) => new Date(f.base + hours * HOUR);

beforeEach(async () => {
  assertFixtureDatabase();
  config.ensureConfig.mockResolvedValue({
    sellerKybRequired: false,
    buyerKycRequired: false,
    buyerKycThresholdAmount: 5000000,
    defaultCurrency: 'IDR',
    paymentSimulationMode: 'WALLET'
  });
  f = {
    buyer: randomUUID(),
    other: randomUUID(),
    seller: randomUUID(),
    category: randomUUID(),
    asset: randomUUID(),
    base: Math.ceil(Date.now() / HOUR) * HOUR + 48 * HOUR
  };
  await prisma.user.createMany({
    data: ['buyer', 'seller', 'other'].map((name) => ({
      id: f[name],
      name: 'Synthetic review identity',
      email: `${f[name]}@example.test`,
      passwordHash: 'integration-only-not-login',
      status: 'ACTIVE',
      verificationStatus: user(name).verificationStatus
    }))
  });
  await assignFixtureRoles(prisma, [
    [f.buyer, 'BUYER'],
    [f.other, 'BUYER'],
    [f.seller, 'VENDOR']
  ]);
  await prisma.category.create({
    data: {
      id: f.category,
      name: 'Review category',
      slug: `review-${f.category}`,
      status: 'ACTIVE',
      durationUnit: 'hour',
      trackingEnabled: true
    }
  });
  await prisma.asset.create({
    data: {
      id: f.asset,
      ownerId: f.seller,
      categoryId: f.category,
      name: 'Synthetic review resource',
      locationMode: 'MOVING',
      assetType: 'OTHER',
      status: 'ACTIVE',
      totalQuantity: 1,
      baseLocation: 'Jakarta',
      metadata: { rentalPricing: { unitPriceAmount: 1000000 } }
    }
  });
  const slot = await prisma.assetAvailability.create({
    data: { assetId: f.asset, startAt: at(0), endAt: at(48), priceAmount: 1000000, status: 'AVAILABLE' }
  });
  rental = await rentalService.create(auth('buyer'), user('buyer'), {
    availabilityId: slot.id,
    startAt: at(2),
    endAt: at(4)
  });
  await walletService.topUp(auth('buyer'), { amount: 10000000, currency: 'IDR' }, randomUUID());
  await paymentService.create(
    auth('buyer'),
    user('buyer'),
    { targetType: 'RENTAL_ORDER', targetId: rental.id },
    randomUUID()
  );
});
afterEach(async () => {
  const ids = [f.buyer, f.seller, f.other];
  await prisma.trackingUnit.deleteMany({ where: { assetId: f.asset } });
  await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
  await prisma.rentalChangeRequest.deleteMany({ where: { rentalOrder: { assetId: f.asset } } });
  await prisma.walletTransaction.deleteMany({ where: { userId: { in: ids } } });
  await prisma.idempotencyRecord.deleteMany({ where: { userId: { in: ids } } });
  await prisma.payment.deleteMany({ where: { payerId: { in: ids } } });
  await prisma.orderTimelineEvent.deleteMany({ where: { rentalOrder: { assetId: f.asset } } });
  await prisma.rentalOrder.deleteMany({ where: { assetId: f.asset } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.assetAvailability.deleteMany({ where: { assetId: f.asset } });
  await prisma.asset.deleteMany({ where: { id: f.asset } });
  await prisma.category.deleteMany({ where: { id: f.category } });
  await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
});
afterAll(() => prisma.$disconnect());

it('R2: allows a one-unit paid rental to extend into adjacent free supply', async () => {
  const request = await changeService.propose(rental.id, auth('buyer'), { startAt: at(2), endAt: at(5) });
  await changeService.accept(rental.id, request.id, auth('seller'));
  const saved = await prisma.rentalOrder.findUniqueOrThrow({
    where: { id: rental.id },
    include: { payment: true }
  });
  expect(saved.bookingEndAt).toEqual(at(5));
  expect(Number(saved.priceAmount)).toBe(3000000);
  expect(Number(saved.payment.amount)).toBe(2000000);
});

it('R1: enforces KYC when an accepted amendment crosses the transaction threshold', async () => {
  const proposal = await changeService.propose(rental.id, auth('buyer'), { startAt: at(5), endAt: at(11) });
  const result = await changeService.accept(rental.id, proposal.id, auth('seller')).then(
    (data) => ({ accepted: true, data }),
    (error) => ({ accepted: false, status: error.statusCode })
  );
  const saved = await prisma.rentalOrder.findUniqueOrThrow({ where: { id: rental.id } });
  const buyer = await prisma.user.findUniqueOrThrow({ where: { id: f.buyer } });
  expect(result.accepted).toBe(false);
  expect(result.status).toBe(403);
  expect(Number(saved.priceAmount)).toBe(2000000);
  expect(buyer.verificationStatus).toBe('UNVERIFIED');
  expect(Number((await prisma.wallet.findUniqueOrThrow({ where: { userId: f.buyer } })).balance)).toBe(
    8000000
  );
});

it('R3: excludes tracking units under an archived category from the catalog', async () => {
  await tracking.create(auth('seller'), user('seller'), {
    assetId: f.asset,
    label: 'Synthetic demo',
    routeCoordinates: [
      [106.801, -6.101],
      [106.851, -6.121]
    ],
    durationSeconds: 300,
    catalogVisible: true
  });
  await prisma.category.update({ where: { id: f.category }, data: { status: 'ARCHIVED' } });
  const catalog = await tracking.list(auth('buyer'), { assetId: f.asset, page: 1, limit: 20 });
  expect(catalog.items).toHaveLength(0);
});

it('requires KYC at the exact threshold, not just above it', async () => {
  const proposal = await changeService.propose(rental.id, auth('buyer'), { startAt: at(5), endAt: at(10) });
  await expect(changeService.accept(rental.id, proposal.id, auth('seller'))).rejects.toMatchObject({
    statusCode: 403
  });
});

it('includes the frozen deposit when checking the amended transaction threshold', async () => {
  await prisma.asset.update({
    where: { id: f.asset },
    data: { metadata: { rentalPricing: { unitPriceAmount: 1000000, depositAmount: 1000000 } } }
  });
  const source = await prisma.assetAvailability.findFirstOrThrow({
    where: { assetId: f.asset, status: 'AVAILABLE', startAt: { lte: at(14) }, endAt: { gte: at(16) } }
  });
  const deposited = await rentalService.create(auth('buyer'), user('buyer'), {
    availabilityId: source.id,
    startAt: at(14),
    endAt: at(16)
  });
  await paymentService.create(
    auth('buyer'),
    user('buyer'),
    { targetType: 'RENTAL_ORDER', targetId: deposited.id },
    randomUUID()
  );
  const proposal = await changeService.propose(deposited.id, auth('buyer'), {
    startAt: at(20),
    endAt: at(24)
  });
  expect(proposal.proposedPriceAmount).toBe(4000000);
  await expect(changeService.accept(deposited.id, proposal.id, auth('seller'))).rejects.toMatchObject({
    statusCode: 403
  });
});

it.each(['SUSPENDED', 'DELETED'])('does not debit a %s Buyer when the Seller accepts', async (status) => {
  const proposal = await changeService.propose(rental.id, auth('buyer'), { startAt: at(5), endAt: at(8) });
  await prisma.user.update({ where: { id: f.buyer }, data: { status } });
  await expect(changeService.accept(rental.id, proposal.id, auth('seller'))).rejects.toMatchObject({
    statusCode: 409
  });
  expect(Number((await prisma.wallet.findUniqueOrThrow({ where: { userId: f.buyer } })).balance)).toBe(
    8000000
  );
});

it('enforces the current KYB policy on the Seller even when the Buyer accepts', async () => {
  const proposal = await changeService.propose(rental.id, auth('seller'), { startAt: at(5), endAt: at(8) });
  config.ensureConfig.mockResolvedValue({
    sellerKybRequired: true,
    buyerKycRequired: false,
    buyerKycThresholdAmount: 5000000,
    defaultCurrency: 'IDR',
    paymentSimulationMode: 'WALLET'
  });
  await prisma.user.update({ where: { id: f.seller }, data: { verificationStatus: 'UNVERIFIED' } });
  await expect(changeService.accept(rental.id, proposal.id, auth('buyer'))).rejects.toMatchObject({
    statusCode: 403
  });
});

it('charges a verified Buyer the higher total once under two simultaneous accept requests', async () => {
  await prisma.user.update({ where: { id: f.buyer }, data: { verificationStatus: 'VERIFIED' } });
  const proposal = await changeService.propose(rental.id, auth('buyer'), { startAt: at(5), endAt: at(11) });
  const results = await Promise.allSettled([
    changeService.accept(rental.id, proposal.id, auth('seller')),
    changeService.accept(rental.id, proposal.id, auth('seller'))
  ]);
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((result) => result.status === 'rejected').reason.statusCode).toBe(409);
  expect(Number((await prisma.wallet.findUniqueOrThrow({ where: { userId: f.buyer } })).balance)).toBe(
    4000000
  );
  expect(
    await prisma.walletTransaction.count({
      where: { userId: f.buyer, description: 'Selisih perubahan jadwal sewa' }
    })
  ).toBe(1);
});

it('never lets a concurrent booking and amendment occupy the same last unit', async () => {
  const proposal = await changeService.propose(rental.id, auth('buyer'), { startAt: at(6), endAt: at(9) });
  const source = await prisma.assetAvailability.findFirstOrThrow({
    where: { assetId: f.asset, status: 'AVAILABLE', startAt: { lte: at(6) }, endAt: { gte: at(9) } }
  });
  const results = await Promise.allSettled([
    changeService.accept(rental.id, proposal.id, auth('seller')),
    rentalService.create(auth('other'), user('other'), {
      availabilityId: source.id,
      startAt: at(6),
      endAt: at(9)
    })
  ]);
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((result) => result.status === 'rejected').reason.statusCode).toBe(409);
});

it('supports partial overlap and shrink without changing the original receipt', async () => {
  for (const [start, end] of [
    [3, 5],
    [3, 4]
  ]) {
    const proposal = await changeService.propose(rental.id, auth('buyer'), {
      startAt: at(start),
      endAt: at(end)
    });
    await changeService.accept(rental.id, proposal.id, auth('seller'));
  }
  const saved = await prisma.rentalOrder.findUniqueOrThrow({
    where: { id: rental.id },
    include: { payment: true }
  });
  expect(saved.bookingStartAt).toEqual(at(3));
  expect(saved.bookingEndAt).toEqual(at(4));
  expect(Number(saved.priceAmount)).toBe(1000000);
  expect(Number(saved.payment.amount)).toBe(2000000);
});

it('does not join adjacent supply whose tariff differs', async () => {
  await prisma.assetAvailability.updateMany({
    where: { assetId: f.asset, status: 'AVAILABLE', startAt: at(4) },
    data: { priceAmount: 1200000 }
  });
  await expect(
    changeService.propose(rental.id, auth('buyer'), { startAt: at(2), endAt: at(5) })
  ).rejects.toMatchObject({ statusCode: 409 });
});

it('notifies the other party when the proposer withdraws the pending change', async () => {
  const proposal = await changeService.propose(rental.id, auth('buyer'), { startAt: at(5), endAt: at(8) });
  await changeService.withdraw(rental.id, proposal.id, auth('buyer'));
  expect(
    await prisma.notification.count({
      where: { userId: f.seller, type: 'RENTAL_CHANGE_ANSWERED', referenceId: rental.id }
    })
  ).toBe(1);
});

it('uses the duration unit frozen in the paid order after category configuration changes', async () => {
  await prisma.category.update({ where: { id: f.category }, data: { durationUnit: 'day' } });
  const proposal = await changeService.propose(rental.id, auth('buyer'), { startAt: at(2), endAt: at(5) });
  expect(proposal.billableUnits).toBe(3);
  expect(proposal.proposedPriceAmount).toBe(3000000);
  await changeService.accept(rental.id, proposal.id, auth('seller'));
  const saved = await prisma.rentalOrder.findUniqueOrThrow({ where: { id: rental.id } });
  expect(saved.durationUnit).toBe('hour');
  expect(Number(saved.priceAmount)).toBe(3000000);
});

it('extends a pooled reservation without freeing another booking or exceeding total stock', async () => {
  await prisma.asset.update({ where: { id: f.asset }, data: { totalQuantity: 3 } });
  await prisma.user.update({ where: { id: f.buyer }, data: { verificationStatus: 'VERIFIED' } });
  const source = await prisma.assetAvailability.findFirstOrThrow({
    where: { assetId: f.asset, status: 'AVAILABLE', startAt: { lte: at(14) }, endAt: { gte: at(20) } }
  });
  const pooled = await rentalService.create(auth('buyer'), user('buyer'), {
    availabilityId: source.id,
    startAt: at(14),
    endAt: at(16),
    quantity: 2
  });
  await paymentService.create(
    auth('buyer'),
    user('buyer'),
    { targetType: 'RENTAL_ORDER', targetId: pooled.id },
    randomUUID()
  );
  const other = await rentalService.create(auth('other'), user('other'), {
    availabilityId: source.id,
    startAt: at(14),
    endAt: at(20),
    quantity: 1
  });
  const proposal = await changeService.propose(pooled.id, auth('buyer'), { startAt: at(14), endAt: at(18) });
  await changeService.accept(pooled.id, proposal.id, auth('seller'));
  const saved = await prisma.rentalOrder.findUniqueOrThrow({ where: { id: pooled.id } });
  expect(saved.quantity).toBe(2);
  expect(Number(saved.priceAmount)).toBe(8000000);
  const otherSlot = await prisma.rentalOrder.findUniqueOrThrow({
    where: { id: other.id },
    include: { availability: true }
  });
  expect(otherSlot.availability.status).toBe('RESERVED');
  await expect(
    rentalService.create(auth('other'), user('other'), {
      availabilityId: source.id,
      startAt: at(17),
      endAt: at(18),
      quantity: 1
    })
  ).rejects.toMatchObject({ statusCode: 409 });
});
