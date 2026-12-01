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
const paymentService = require('../src/modules/payments/payment.service');
const walletService = require('../src/modules/wallets/wallet.service');
const { Prisma } = require('@prisma/client');
const { MAX_MONEY } = require('../src/utils/money');

// The deposit is a simulation: charged with the rent, returned in full when the rental
// completes, without deductions or disputes (user decision of 21 October 2026).
const f = {
  seller: randomUUID(),
  buyer: randomUUID(),
  asset: randomUUID(),
  category: randomUUID()
};
const auth = (userId, role) => ({ userId, roles: [role] });
const buyerUser = { id: f.buyer, roles: ['BUYER'], verificationStatus: 'VERIFIED' };

async function balance() {
  return Number((await prisma.wallet.findFirst({ where: { userId: f.buyer } })).balance);
}

describe('PostgreSQL simulated rental deposit', () => {
  beforeAll(async () => {
    await prisma.user.createMany({
      data: [f.seller, f.buyer].map((id) => ({
        id,
        name: 'Deposit test identity',
        email: `${id}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      }))
    });
    await assignFixtureRoles(prisma, [
      [f.buyer, 'BUYER'],
      [f.seller, 'VENDOR']
    ]);
    await prisma.category.create({
      data: {
        id: f.category,
        name: 'Generic deposit resource',
        slug: `deposit-${f.category}`,
        durationUnit: 'hour',
        status: 'ACTIVE'
      }
    });
    await prisma.asset.create({
      data: {
        id: f.asset,
        ownerId: f.seller,
        categoryId: f.category,
        name: 'Deposit resource',
        assetType: 'OTHER',
        status: 'ACTIVE',
        baseLocation: 'Jakarta',
        metadata: { rentalPricing: { unitPriceAmount: 150000, depositAmount: 200000 } }
      }
    });
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { userId: { in: [f.buyer, f.seller] } } });
    await prisma.walletTransaction.deleteMany({ where: { userId: f.buyer } });
    await prisma.idempotencyRecord.deleteMany({ where: { userId: f.buyer } });
    await prisma.payment.deleteMany({ where: { payerId: f.buyer } });
    await prisma.orderTimelineEvent.deleteMany({ where: { rentalOrder: { assetId: f.asset } } });
    await prisma.rentalOrder.deleteMany({ where: { assetId: f.asset } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: [f.buyer, f.seller] } } });
    await prisma.assetAvailability.deleteMany({ where: { assetId: f.asset } });
    await prisma.asset.deleteMany({ where: { id: f.asset } });
    await prisma.category.deleteMany({ where: { id: f.category } });
    await prisma.wallet.deleteMany({ where: { userId: f.buyer } });
    await prisma.user.deleteMany({ where: { id: { in: [f.seller, f.buyer] } } });
    await prisma.$disconnect();
  });

  it('charges rent plus deposit, then returns the whole deposit once on completion', async () => {
    const now = Date.now();
    const startAt = new Date(now + 4000);
    const endAt = new Date(now + 6000);
    const slot = await prisma.assetAvailability.create({
      data: {
        assetId: f.asset,
        status: 'AVAILABLE',
        startAt,
        endAt,
        priceAmount: 150000,
        currency: 'IDR'
      }
    });
    const buyerAuth = auth(f.buyer, 'BUYER');
    const sellerAuth = auth(f.seller, 'VENDOR');

    const rental = await rentalService.create(buyerAuth, buyerUser, {
      availabilityId: slot.id,
      startAt,
      endAt
    });
    expect(rental).toMatchObject({ priceAmount: 150000, depositAmount: 200000, depositRefundedAt: null });

    await walletService.topUp(buyerAuth, { amount: 1000000, currency: 'IDR' }, randomUUID());
    const { data: payment } = await paymentService.create(
      buyerAuth,
      buyerUser,
      { targetType: 'RENTAL_ORDER', targetId: rental.id },
      randomUUID()
    );
    expect(payment.amount).toBe(350000);
    expect(await balance()).toBe(650000);
    const stored = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(stored.receiptSnapshot.transaction.pricing).toMatchObject({
      totalAmount: 350000,
      rentAmount: 150000,
      depositAmount: 200000,
      depositPolicy: 'SIMULATED_RETURNED_IN_FULL_ON_COMPLETION'
    });

    const maximum = new Prisma.Decimal(MAX_MONEY);
    await expect(
      walletService.topUp(
        buyerAuth,
        { amount: maximum.sub(650000).toNumber(), currency: 'IDR' },
        randomUUID()
      )
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(await balance()).toBe(650000);
    const amountWithRefundHeadroom = maximum.sub(1000000).toNumber();
    const competingTopUps = await Promise.allSettled([
      walletService.topUp(buyerAuth, { amount: amountWithRefundHeadroom, currency: 'IDR' }, randomUUID()),
      walletService.topUp(buyerAuth, { amount: amountWithRefundHeadroom, currency: 'IDR' }, randomUUID())
    ]);
    expect(competingTopUps.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(competingTopUps.find((item) => item.status === 'rejected').reason).toMatchObject({
      statusCode: 409
    });
    expect(await balance()).toBe(maximum.sub(350000).toNumber());

    await new Promise((resolve) => setTimeout(resolve, Math.max(0, endAt.getTime() - Date.now()) + 100));
    const completed = await rentalService.complete(rental.id, sellerAuth, {
      completionNote: 'Synthetic deposit test; no physical service.'
    });
    expect(completed.status).toBe('COMPLETED');
    expect(completed.depositRefundedAt).not.toBeNull();
    expect(await balance()).toBe(maximum.sub(150000).toNumber());
    const refunds = await prisma.walletTransaction.findMany({
      where: { userId: f.buyer, type: 'REFUND', referenceId: rental.id }
    });
    expect(refunds).toHaveLength(1);
    expect(Number(refunds[0].amount)).toBe(200000);
    const event = await prisma.orderTimelineEvent.findFirst({
      where: { rentalOrderId: rental.id, eventType: 'COMPLETED' }
    });
    expect(event.message).toContain('Deposit IDR 200000 dikembalikan penuh ke wallet Buyer.');

    // A second completion attempt changes nothing and returns no second deposit.
    await expect(
      rentalService.complete(rental.id, sellerAuth, {
        completionNote: 'Synthetic deposit test; no physical service.'
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(await balance()).toBe(maximum.sub(150000).toNumber());
    // The original receipt keeps the amounts paid at the time.
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).amount.toString()).toBe(
      '350000'
    );
  });
});
