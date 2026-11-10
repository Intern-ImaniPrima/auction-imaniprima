const { randomUUID } = require('node:crypto');

jest.mock('../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn().mockResolvedValue({
    sellerKybRequired: false,
    buyerKycRequired: false,
    buyerKycThresholdAmount: null,
    defaultCurrency: 'IDR',
    paymentSimulationMode: 'WALLET'
  })
}));

const prisma = require('../src/config/prisma');
const { assignFixtureRoles } = require('./support/fixture-roles');
const rentalService = require('../src/modules/rentals/rental.service');
const changeService = require('../src/modules/rentals/rental-change.service');
const paymentService = require('../src/modules/payments/payment.service');
const walletService = require('../src/modules/wallets/wallet.service');

// A paid rental moves to another schedule only when both parties agree; any refusal keeps the
// original order, reservation and wallet untouched.
const f = {
  seller: randomUUID(),
  buyer: randomUUID(),
  otherBuyer: randomUUID(),
  asset: randomUUID(),
  category: randomUUID()
};
const auth = (userId, role) => ({ userId, roles: [role] });
const buyerAuth = auth(f.buyer, 'BUYER');
const sellerAuth = auth(f.seller, 'VENDOR');
const otherAuth = auth(f.otherBuyer, 'BUYER');
const user = (id) => ({ id, roles: ['BUYER'], verificationStatus: 'VERIFIED' });
const HOUR = 3600000;
const base = new Date(Math.ceil(Date.now() / HOUR) * HOUR + 48 * HOUR);
const at = (hours) => new Date(base.getTime() + hours * HOUR);

async function balance() {
  return Number((await prisma.wallet.findFirst({ where: { userId: f.buyer } })).balance);
}

async function windowCovering(startAt, endAt) {
  return prisma.assetAvailability.findFirst({
    where: { assetId: f.asset, status: 'AVAILABLE', startAt: { lte: startAt }, endAt: { gte: endAt } }
  });
}

describe('PostgreSQL rental schedule change with both parties consent', () => {
  let rental;

  beforeAll(async () => {
    await prisma.user.createMany({
      data: [f.seller, f.buyer, f.otherBuyer].map((id) => ({
        id,
        name: 'Change test identity',
        email: `${id}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      }))
    });
    await assignFixtureRoles(prisma, [
      [f.buyer, 'BUYER'],
      [f.otherBuyer, 'BUYER'],
      [f.seller, 'VENDOR']
    ]);
    await prisma.category.create({
      data: {
        id: f.category,
        name: 'Generic change resource',
        slug: `change-${f.category}`,
        durationUnit: 'hour',
        status: 'ACTIVE'
      }
    });
    await prisma.asset.create({
      data: {
        id: f.asset,
        ownerId: f.seller,
        categoryId: f.category,
        name: 'Change resource',
        assetType: 'OTHER',
        status: 'ACTIVE',
        baseLocation: 'Jakarta',
        metadata: { rentalPricing: { unitPriceAmount: 100000 } }
      }
    });
    const slot = await prisma.assetAvailability.create({
      data: {
        assetId: f.asset,
        status: 'AVAILABLE',
        startAt: at(0),
        endAt: at(48),
        priceAmount: 100000,
        currency: 'IDR'
      }
    });
    rental = await rentalService.create(buyerAuth, user(f.buyer), {
      availabilityId: slot.id,
      startAt: at(2),
      endAt: at(4)
    });
    await walletService.topUp(buyerAuth, { amount: 1000000, currency: 'IDR' }, randomUUID());
    await paymentService.create(
      buyerAuth,
      user(f.buyer),
      { targetType: 'RENTAL_ORDER', targetId: rental.id },
      randomUUID()
    );
    expect(await balance()).toBe(800000);
  });

  afterAll(async () => {
    const ids = [f.buyer, f.otherBuyer, f.seller];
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
    await prisma.$disconnect();
  });

  it('moves to a longer schedule after the Seller accepts and charges only the difference', async () => {
    const proposal = await changeService.propose(rental.id, buyerAuth, {
      startAt: at(5),
      endAt: at(8),
      note: 'Acara mundur tiga jam.'
    });
    expect(proposal).toMatchObject({
      status: 'PENDING',
      previousPriceAmount: 200000,
      proposedPriceAmount: 300000,
      priceDifference: 100000,
      billableUnits: 3
    });
    // The order stays as booked while the proposal waits.
    expect((await prisma.rentalOrder.findUnique({ where: { id: rental.id } })).bookingStartAt).toEqual(at(2));

    await expect(changeService.accept(rental.id, proposal.id, buyerAuth)).rejects.toMatchObject({
      statusCode: 403
    });
    await expect(changeService.withdraw(rental.id, proposal.id, sellerAuth)).rejects.toMatchObject({
      statusCode: 403
    });
    await expect(
      changeService.propose(rental.id, sellerAuth, { startAt: at(6), endAt: at(7) })
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      changeService.propose(rental.id, otherAuth, { startAt: at(6), endAt: at(7) })
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(changeService.list(rental.id, otherAuth)).rejects.toMatchObject({ statusCode: 404 });

    const accepted = await changeService.accept(rental.id, proposal.id, sellerAuth, { note: 'Siap.' });
    expect(accepted).toMatchObject({ status: 'ACCEPTED', respondedById: f.seller, responseNote: 'Siap.' });
    const moved = await prisma.rentalOrder.findUnique({
      where: { id: rental.id },
      include: { payment: true }
    });
    expect(moved).toMatchObject({
      status: 'CONFIRMED',
      bookingStartAt: at(5),
      bookingEndAt: at(8),
      billableUnits: 3
    });
    expect(moved.priceAmount.toString()).toBe('300000');
    // The original receipt keeps what was paid at booking time.
    expect(moved.payment.amount.toString()).toBe('200000');
    expect(await balance()).toBe(700000);
    // The old slot is free for others again; the new one is held for this order.
    expect(await windowCovering(at(2), at(4))).not.toBeNull();
    expect(await windowCovering(at(5), at(8))).toBeNull();
    const notice = await prisma.notification.findFirst({
      where: { userId: f.buyer, type: 'RENTAL_CHANGE_ANSWERED' }
    });
    expect(notice.message).toContain('Selisih IDR 100000 dibayar dari wallet Buyer.');
  });

  it('returns the difference when the Buyer accepts a shorter schedule from the Seller', async () => {
    const proposal = await changeService.propose(rental.id, sellerAuth, { startAt: at(5), endAt: at(6) });
    expect(proposal.priceDifference).toBe(-200000);
    await changeService.accept(rental.id, proposal.id, buyerAuth);
    expect(await balance()).toBe(900000);
    const refund = await prisma.walletTransaction.findFirst({
      where: { userId: f.buyer, type: 'REFUND', referenceId: rental.id }
    });
    expect(Number(refund.amount)).toBe(200000);
    expect(await windowCovering(at(6), at(8))).not.toBeNull();
  });

  it('keeps the original order when the other party rejects', async () => {
    const proposal = await changeService.propose(rental.id, buyerAuth, { startAt: at(10), endAt: at(12) });
    await expect(changeService.reject(rental.id, proposal.id, buyerAuth)).rejects.toMatchObject({
      statusCode: 403
    });
    const rejected = await changeService.reject(rental.id, proposal.id, sellerAuth, {
      note: 'Unit dipakai.'
    });
    expect(rejected.status).toBe('REJECTED');
    await expect(changeService.accept(rental.id, proposal.id, sellerAuth)).rejects.toMatchObject({
      statusCode: 409
    });
    const kept = await prisma.rentalOrder.findUnique({ where: { id: rental.id } });
    expect(kept).toMatchObject({ bookingStartAt: at(5), bookingEndAt: at(6) });
    expect(await balance()).toBe(900000);
    expect(await windowCovering(at(10), at(12))).not.toBeNull();
  });

  it('refuses a schedule another Buyer already holds when it is proposed', async () => {
    const other = await rentalService.create(otherAuth, user(f.otherBuyer), {
      availabilityId: (await windowCovering(at(20), at(22))).id,
      startAt: at(20),
      endAt: at(22)
    });
    expect(other.status).toBe('PENDING_PAYMENT');
    await expect(
      changeService.propose(rental.id, buyerAuth, { startAt: at(21), endAt: at(23) })
    ).rejects.toMatchObject({ statusCode: 409 });
    // The dry run rolled back: the order still holds its own slot and nothing was recorded.
    expect(await windowCovering(at(5), at(6))).toBeNull();
    expect(
      await prisma.rentalChangeRequest.count({ where: { rentalOrderId: rental.id, status: 'PENDING' } })
    ).toBe(0);
  });

  it('rolls back the whole move when the Buyer wallet cannot cover the difference', async () => {
    const proposal = await changeService.propose(rental.id, buyerAuth, { startAt: at(24), endAt: at(47) });
    expect(proposal.priceDifference).toBe(2200000);
    await expect(changeService.accept(rental.id, proposal.id, sellerAuth)).rejects.toMatchObject({
      statusCode: 409
    });
    const kept = await prisma.rentalOrder.findUnique({ where: { id: rental.id } });
    expect(kept).toMatchObject({ bookingStartAt: at(5), bookingEndAt: at(6) });
    expect(await balance()).toBe(900000);
    expect(await windowCovering(at(5), at(6))).toBeNull();
    expect(await windowCovering(at(24), at(47))).not.toBeNull();

    // The database still refuses a schedule edit that no accepted request backs, or a new rate.
    await expect(
      prisma.rentalOrder.update({
        where: { id: rental.id },
        data: { bookingEndAt: at(7), billableUnits: 2, priceAmount: 200000 }
      })
    ).rejects.toThrow(/immutable/);
    await expect(
      prisma.rentalOrder.update({ where: { id: rental.id }, data: { unitPriceAmount: 1, priceAmount: 1 } })
    ).rejects.toThrow(/immutable/);

    const withdrawn = await changeService.withdraw(rental.id, proposal.id, buyerAuth);
    expect(withdrawn.status).toBe('WITHDRAWN');
    const { items } = await changeService.list(rental.id, sellerAuth);
    expect(items.map((item) => item.status)).toEqual(['WITHDRAWN', 'REJECTED', 'ACCEPTED', 'ACCEPTED']);
  });
});
