const { randomUUID } = require('node:crypto');
const bcrypt = require('bcrypt');
const http = require('supertest');
const prisma = require('../src/config/prisma');
const app = require('../src/app');
const { assignFixtureRoles } = require('./support/fixture-roles');
const bids = require('../src/modules/bids/bid.service');
const allocations = require('../src/modules/auctions/auction-allocation.service');
const groups = require('../src/modules/order-groups/order-group.service');
const orders = require('../src/modules/orders/order.service');
const expiry = require('../src/modules/orders/order-expiration.service');
const payments = require('../src/modules/payments/payment.service');
const wallets = require('../src/modules/wallets/wallet.service');

// A multi-Seller award is one group: confirmed, paid, cancelled and expired as a whole, while each
// Seller keeps its own order and receipt.
const startAt = new Date('2099-11-02T02:00Z');
const endAt = new Date('2099-11-02T10:00Z');
const at = (hours) => new Date(+startAt + hours * 3600000);
const auth = (id, role = 'BUYER') => ({ userId: id, roles: [role] });
const user = (id, role = 'BUYER') => ({ id, roles: [role], verificationStatus: 'VERIFIED' });
const basePolicy = {
  listingApprovalRequired: false,
  sellerKybRequired: false,
  buyerKycRequired: false,
  buyerKycThresholdAmount: null,
  defaultCurrency: 'IDR',
  paymentSimulationMode: 'WALLET'
};
let f;
let config;
let previousPolicy;

async function quotes() {
  const unit = await bids.create(auth(f.seller, 'VENDOR'), user(f.seller, 'VENDOR'), {
    auctionId: f.auction,
    assetId: f.asset,
    priceBasis: 'PER_UNIT',
    unitOfferAmount: 1000000,
    quantity: 4
  });
  const fixed = await bids.create(auth(f.seller2, 'VENDOR'), user(f.seller2, 'VENDOR'), {
    auctionId: f.auction,
    assetId: f.asset2,
    quantity: 2,
    amount: 1500000
  });
  const extra = await bids.create(auth(f.seller3, 'VENDOR'), user(f.seller3, 'VENDOR'), {
    auctionId: f.auction,
    assetId: f.asset3,
    quantity: 2,
    amount: 1900000
  });
  return { unit, fixed, extra, selections: [{ bidId: unit.id, quantity: 4 }, { bidId: fixed.id }] };
}
const confirm = (selections, actor = auth(f.buyer)) =>
  allocations.confirm(f.auction, actor, { allocations: selections });
const pay = (groupId, key = randomUUID()) => groups.pay(auth(f.buyer), user(f.buyer), groupId, key);
const balance = async () => Number((await prisma.wallet.findUnique({ where: { userId: f.buyer } })).balance);
async function reservedUnits(assetId) {
  const rows = await prisma.assetAvailability.findMany({
    where: { assetId, status: 'RESERVED' },
    select: { quantity: true }
  });
  return rows.reduce((sum, row) => sum + row.quantity, 0);
}

describe('PostgreSQL multi-Seller award group lifecycle', () => {
  beforeAll(async () => {
    const existing = await prisma.marketplaceConfig.findFirst({ orderBy: { createdAt: 'asc' } });
    previousPolicy = existing
      ? Object.fromEntries(Object.keys(basePolicy).map((key) => [key, existing[key]]))
      : null;
    config = existing
      ? await prisma.marketplaceConfig.update({ where: { id: existing.id }, data: basePolicy })
      : await prisma.marketplaceConfig.create({ data: basePolicy });
  });
  beforeEach(async () => {
    await prisma.marketplaceConfig.update({ where: { id: config.id }, data: basePolicy });
    f = Object.fromEntries(
      [
        'buyer',
        'otherBuyer',
        'seller',
        'seller2',
        'seller3',
        'asset',
        'asset2',
        'asset3',
        'category',
        'request',
        'auction'
      ].map((key) => [key, randomUUID()])
    );
    await prisma.user.createMany({
      data: [f.buyer, f.otherBuyer, f.seller, f.seller2, f.seller3].map((id) => ({
        id,
        name: 'Synthetic group identity',
        email: id + '@example.test',
        passwordHash: 'not-a-login',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED'
      }))
    });
    await assignFixtureRoles(prisma, [
      [f.buyer, 'BUYER'],
      [f.otherBuyer, 'BUYER'],
      [f.seller, 'VENDOR'],
      [f.seller2, 'VENDOR'],
      [f.seller3, 'VENDOR']
    ]);
    await prisma.category.create({
      data: {
        id: f.category,
        name: 'Synthetic group units',
        slug: f.category,
        durationUnit: 'hour',
        status: 'ACTIVE'
      }
    });
    for (const [id, ownerId] of [
      [f.asset, f.seller],
      [f.asset2, f.seller2],
      [f.asset3, f.seller3]
    ]) {
      await prisma.asset.create({
        data: {
          id,
          ownerId,
          categoryId: f.category,
          name: 'Interchangeable group units',
          assetType: 'OTHER',
          status: 'ACTIVE',
          totalQuantity: 4,
          baseLocation: 'Jakarta',
          metadata: { rentalPricing: { unitPriceAmount: 200000, currency: 'IDR' } }
        }
      });
      await prisma.assetAvailability.create({
        data: {
          assetId: id,
          startAt: at(-24),
          endAt: at(48),
          status: 'AVAILABLE',
          priceAmount: 200000,
          currency: 'IDR'
        }
      });
    }
    await prisma.serviceRequest.create({
      data: {
        id: f.request,
        buyerId: f.buyer,
        categoryId: f.category,
        title: 'Synthetic six unit event',
        requestType: 'OTHER',
        startAt,
        endAt,
        quantity: 6,
        maxQuantity: 6,
        fulfillmentMode: 'MULTI_SELLER',
        maxBudget: 8000000,
        status: 'ON_AUCTION'
      }
    });
    await prisma.auction.create({
      data: {
        id: f.auction,
        creatorId: f.buyer,
        serviceRequestId: f.request,
        title: 'Synthetic group auction',
        auctionType: 'REVERSE',
        startAt: new Date(Date.now() - 60000),
        endAt: new Date(Date.now() + 3600000),
        startingPrice: 8000000,
        status: 'OPEN'
      }
    });
  });
  afterEach(async () => {
    const actors = [f.buyer, f.otherBuyer, f.seller, f.seller2, f.seller3];
    await prisma.notification.deleteMany({ where: { userId: { in: actors } } });
    await prisma.orderTimelineEvent.deleteMany({ where: { order: { auctionId: f.auction } } });
    await prisma.walletTransaction.deleteMany({ where: { userId: { in: actors } } });
    await prisma.payment.deleteMany({ where: { payerId: { in: actors } } });
    await prisma.idempotencyRecord.deleteMany({ where: { userId: { in: actors } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: actors } } });
    await prisma.order.deleteMany({ where: { auctionId: f.auction } });
    await prisma.orderGroup.deleteMany({ where: { auctionId: f.auction } });
    await prisma.bid.deleteMany({ where: { bidderId: { in: actors } } });
    await prisma.auction.deleteMany({ where: { creatorId: { in: actors } } });
    await prisma.serviceRequest.deleteMany({ where: { buyerId: { in: actors } } });
    await prisma.asset.deleteMany({ where: { ownerId: { in: actors } } });
    await prisma.category.deleteMany({ where: { id: f.category } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: actors } } });
    await prisma.user.deleteMany({ where: { id: { in: actors } } });
  });
  afterAll(async () => {
    if (config) {
      if (previousPolicy)
        await prisma.marketplaceConfig.update({ where: { id: config.id }, data: previousPolicy });
      else await prisma.marketplaceConfig.delete({ where: { id: config.id } });
    }
    await prisma.$disconnect();
  });

  it('awards the chosen combination as one group with an order per Seller', async () => {
    const { unit, fixed, extra, selections } = await quotes();
    await expect(confirm(selections, auth(f.otherBuyer))).rejects.toMatchObject({ statusCode: 403 });

    const { orderGroupId, orderIds } = await confirm(selections);
    const group = await prisma.orderGroup.findUnique({
      where: { id: orderGroupId },
      include: { orders: true }
    });
    expect(group).toMatchObject({ status: 'PENDING_PAYMENT', buyerId: f.buyer, bookingStartAt: startAt });
    expect(Number(group.totalAmount)).toBe(5500000);
    expect(group.orders.map((order) => order.id).sort()).toEqual([...orderIds].sort());
    const byBid = Object.fromEntries(group.orders.map((order) => [order.winningBidId, order]));
    expect(byBid[unit.id]).toMatchObject({ vendorId: f.seller, quantity: 4, status: 'PENDING_PAYMENT' });
    expect(Number(byBid[unit.id].amount)).toBe(4000000);
    expect(byBid[fixed.id]).toMatchObject({ vendorId: f.seller2, quantity: 2 });
    expect(Number(byBid[fixed.id].amount)).toBe(1500000);
    expect(group.orders.every((order) => +order.paymentExpiresAt === +group.paymentExpiresAt)).toBe(true);

    const statuses = Object.fromEntries(
      (await prisma.bid.findMany({ where: { auctionId: f.auction } })).map((bid) => [bid.id, bid.status])
    );
    expect(statuses).toEqual({ [unit.id]: 'WINNING', [fixed.id]: 'WINNING', [extra.id]: 'REJECTED' });
    expect((await prisma.auction.findUnique({ where: { id: f.auction } })).status).toBe('CLOSED');
    expect(await reservedUnits(f.asset)).toBe(4);
    expect(await reservedUnits(f.asset2)).toBe(2);
    expect(await reservedUnits(f.asset3)).toBe(0);

    await expect(confirm(selections)).rejects.toMatchObject({ statusCode: 409 });
    // A Seller's share cannot be paid alone through the single-order checkout.
    await wallets.topUp(auth(f.buyer), { amount: 9000000, currency: 'IDR' }, randomUUID());
    await expect(
      payments.create(
        auth(f.buyer),
        user(f.buyer),
        { targetType: 'AUCTION_ORDER', targetId: byBid[unit.id].id },
        randomUUID()
      )
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(await balance()).toBe(9000000);
  });

  it('pays every Seller with one wallet debit and keeps a receipt per Seller', async () => {
    const { selections } = await quotes();
    const { orderGroupId } = await confirm(selections);
    await wallets.topUp(auth(f.buyer), { amount: 6000000, currency: 'IDR' }, randomUUID());

    const key = randomUUID();
    const paid = await pay(orderGroupId, key);
    expect(paid.replayed).toBe(false);
    expect(paid.data).toMatchObject({ status: 'CONFIRMED', totalAmount: 5500000 });
    expect(paid.data.orders).toHaveLength(2);
    expect(paid.data.orders.every((order) => order.status === 'CONFIRMED' && order.receiptNumber)).toBe(true);
    expect(await balance()).toBe(500000);

    const debits = await prisma.walletTransaction.findMany({ where: { userId: f.buyer, type: 'PAYMENT' } });
    expect(debits).toHaveLength(1);
    expect(debits[0]).toMatchObject({ referenceType: 'ORDER_GROUP', referenceId: orderGroupId });
    expect(Number(debits[0].amount)).toBe(5500000);
    const receipts = await prisma.payment.findMany({ where: { order: { orderGroupId } } });
    expect(receipts.map((payment) => Number(payment.amount)).sort()).toEqual([1500000, 4000000]);

    // The same request replays; a new request cannot charge the group twice.
    expect((await pay(orderGroupId, key)).replayed).toBe(true);
    await expect(pay(orderGroupId)).rejects.toMatchObject({ statusCode: 409 });
    expect(await balance()).toBe(500000);
    // A paid group is no longer cancellable as a whole or through one of its orders.
    await expect(groups.cancel(orderGroupId, auth(f.buyer))).rejects.toMatchObject({ statusCode: 409 });
    await expect(orders.cancel(paid.data.orders[0].id, auth(f.buyer))).rejects.toMatchObject({
      statusCode: 409
    });
  });

  it('charges once when the Buyer sends two payments for the same group at the same time', async () => {
    const { selections } = await quotes();
    const { orderGroupId } = await confirm(selections);
    await wallets.topUp(auth(f.buyer), { amount: 20000000, currency: 'IDR' }, randomUUID());
    const results = await Promise.allSettled([pay(orderGroupId), pay(orderGroupId)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason).toMatchObject({ statusCode: 409 });
    expect(await balance()).toBe(14500000);
    expect(await prisma.payment.count({ where: { order: { orderGroupId } } })).toBe(2);
  });

  it('pays nobody when the wallet cannot cover the whole group', async () => {
    const { selections } = await quotes();
    const { orderGroupId } = await confirm(selections);
    await wallets.topUp(auth(f.buyer), { amount: 5000000, currency: 'IDR' }, randomUUID());
    await expect(pay(orderGroupId)).rejects.toMatchObject({ statusCode: 409 });
    expect(await balance()).toBe(5000000);
    expect(await prisma.payment.count({ where: { order: { orderGroupId } } })).toBe(0);
    const stored = await prisma.order.findMany({ where: { orderGroupId } });
    expect(stored.every((order) => order.status === 'PENDING_PAYMENT')).toBe(true);
    expect((await prisma.orderGroup.findUnique({ where: { id: orderGroupId } })).status).toBe(
      'PENDING_PAYMENT'
    );
  });

  it('refuses an incomplete or over-budget combination and awards nothing', async () => {
    const { unit, fixed, extra } = await quotes();
    await expect(confirm([{ bidId: unit.id, quantity: 3 }, { bidId: fixed.id }])).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('minimum')
    });
    await prisma.serviceRequest.update({ where: { id: f.request }, data: { maxBudget: 5000000 } });
    await expect(
      confirm([{ bidId: unit.id, quantity: 2 }, { bidId: fixed.id }, { bidId: extra.id }])
    ).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('anggaran') });
    expect(await prisma.order.count({ where: { auctionId: f.auction } })).toBe(0);
    expect(await prisma.orderGroup.count({ where: { auctionId: f.auction } })).toBe(0);
    expect(await reservedUnits(f.asset)).toBe(0);
    expect((await prisma.auction.findUnique({ where: { id: f.auction } })).status).toBe('OPEN');
  });

  it('completes the parent group only when every Seller has completed its share', async () => {
    const { selections } = await quotes();
    const { orderGroupId } = await confirm(selections);
    const group = { id: orderGroupId };
    await wallets.topUp(auth(f.buyer), { amount: 6000000, currency: 'IDR' }, randomUUID());
    await pay(group.id);
    const children = await prisma.order.findMany({
      where: { orderGroupId: group.id },
      orderBy: { id: 'asc' }
    });
    // Advance Date only in this test; paid order snapshots stay immutable in PostgreSQL.
    jest.useFakeTimers({
      doNotFake: [
        'nextTick',
        'queueMicrotask',
        'setImmediate',
        'clearImmediate',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'performance',
        'hrtime'
      ]
    });
    jest.setSystemTime(new Date('2100-01-01T00:00:00Z'));
    try {
      const note = { completionNote: 'Layanan fixture telah dipenuhi sesuai pesanan.' };
      await orders.complete(children[0].id, auth(children[0].vendorId, 'VENDOR'), note);
      expect((await prisma.orderGroup.findUniqueOrThrow({ where: { id: group.id } })).status).toBe(
        'CONFIRMED'
      );
      await orders.complete(children[1].id, auth(children[1].vendorId, 'VENDOR'), note);
      expect((await prisma.orderGroup.findUniqueOrThrow({ where: { id: group.id } })).status).toBe(
        'COMPLETED'
      );
      await expect(
        orders.complete(children[1].id, auth(children[1].vendorId, 'VENDOR'), note)
      ).rejects.toMatchObject({ statusCode: 409 });
    } finally {
      jest.useRealTimers();
    }
  });

  it('applies KYC to the group total even when every Seller share is below the threshold', async () => {
    const { selections } = await quotes();
    await prisma.marketplaceConfig.update({
      where: { id: config.id },
      data: { buyerKycRequired: true, buyerKycThresholdAmount: 5000000 }
    });
    await prisma.user.update({ where: { id: f.buyer }, data: { verificationStatus: 'UNVERIFIED' } });
    await expect(confirm(selections)).rejects.toMatchObject({ statusCode: 403 });
    expect(await prisma.orderGroup.count({ where: { auctionId: f.auction } })).toBe(0);
    expect(await reservedUnits(f.asset)).toBe(0);
  });

  it('cancels the whole group and frees every reservation when one Seller order is cancelled', async () => {
    const { selections } = await quotes();
    const { orderGroupId, orderIds } = await confirm(selections);
    // One Seller may not drop the other Sellers' shares: the group route allows Buyer and Admin only.
    const share = await prisma.order.findUnique({ where: { id: orderIds[0] } });
    await expect(orders.cancel(share.id, auth(share.vendorId, 'VENDOR'))).rejects.toMatchObject({
      statusCode: 403
    });
    expect((await prisma.orderGroup.findUnique({ where: { id: orderGroupId } })).status).toBe(
      'PENDING_PAYMENT'
    );
    await orders.cancel(orderIds[0], auth(f.buyer), { reason: 'Acara diundur bulan depan.' });
    const group = await prisma.orderGroup.findUnique({
      where: { id: orderGroupId },
      include: { orders: true }
    });
    expect(group.status).toBe('CANCELLED');
    expect(group.orders.every((order) => order.status === 'CANCELLED')).toBe(true);
    expect(await reservedUnits(f.asset)).toBe(0);
    expect(await reservedUnits(f.asset2)).toBe(0);
    const notified = await prisma.notification.findMany({
      where: { userId: { in: [f.seller, f.seller2] }, type: 'ORDER_CANCELLED' }
    });
    expect(notified).toHaveLength(2);
    await expect(pay(orderGroupId)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('expires the whole group when the shared payment deadline passes', async () => {
    const { selections } = await quotes();
    const { orderGroupId, orderIds } = await confirm(selections);
    const past = new Date(Date.now() - 1000);
    await prisma.orderGroup.update({ where: { id: orderGroupId }, data: { paymentExpiresAt: past } });
    await prisma.order.updateMany({ where: { orderGroupId }, data: { paymentExpiresAt: past } });

    const result = await expiry.expirePendingOrders({ now: new Date(), orderIds });
    expect(result).toMatchObject({ scanned: 2, expired: 1, skipped: 1, failed: 0 });
    const group = await prisma.orderGroup.findUnique({
      where: { id: orderGroupId },
      include: { orders: true }
    });
    expect(group.status).toBe('CANCELLED');
    expect(group.orders.every((order) => order.status === 'CANCELLED')).toBe(true);
    expect(await reservedUnits(f.asset)).toBe(0);
    expect(await reservedUnits(f.asset2)).toBe(0);
  });

  it('serves the group to its Buyer only and the Seller share to its Seller over HTTP', async () => {
    const { selections } = await quotes();
    const password = 'Local-Order-Group-2099!';
    const loginAs = async (id) => {
      const identity = await prisma.user.update({
        where: { id },
        data: { passwordHash: await bcrypt.hash(password, 12), emailVerifiedAt: new Date() }
      });
      const login = await http(app).post('/api/v1/auth/login').send({ email: identity.email, password });
      expect(login.status).toBe(200);
      return login.body.data.tokens.accessToken;
    };
    const buyer = await loginAs(f.buyer);
    const outsider = await loginAs(f.otherBuyer);
    const seller = await loginAs(f.seller);

    const url = `/api/v1/auctions/${f.auction}/allocations`;
    expect(
      (await http(app).post(url).auth(seller, { type: 'bearer' }).send({ allocations: selections })).status
    ).toBe(403);
    const created = await http(app)
      .post(url)
      .auth(buyer, { type: 'bearer' })
      .send({ allocations: selections });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ status: 'PENDING_PAYMENT', totalAmount: 5500000 });
    const groupId = created.body.data.id;

    expect(
      (await http(app).get(`/api/v1/order-groups/${groupId}`).auth(outsider, { type: 'bearer' })).status
    ).toBe(404);
    expect(
      (await http(app).get(`/api/v1/order-groups/${groupId}`).auth(seller, { type: 'bearer' })).status
    ).toBe(403);
    // The Seller sees its own share and that the award is shared, but not the other Seller's price.
    const sellerView = await http(app).get(`/api/v1/auctions/${f.auction}`).auth(seller, { type: 'bearer' });
    expect(sellerView.body.data.order).toMatchObject({ vendorId: f.seller, amount: 4000000 });
    expect(sellerView.body.data.orderGroup).toEqual({
      id: groupId,
      status: 'PENDING_PAYMENT',
      paymentExpiresAt: expect.any(String),
      orders: [sellerView.body.data.order]
    });
    expect(sellerView.body.data.orderGroup.totalAmount).toBeUndefined();
    expect(JSON.stringify(sellerView.body.data.orderGroup)).not.toContain(f.seller2);
    expect(JSON.stringify(sellerView.body)).not.toContain('1500000');

    await wallets.topUp(auth(f.buyer), { amount: 6000000, currency: 'IDR' }, randomUUID());
    const payUrl = `/api/v1/order-groups/${groupId}/payments`;
    expect((await http(app).post(payUrl).auth(buyer, { type: 'bearer' })).status).toBe(400);
    const paid = await http(app)
      .post(payUrl)
      .auth(buyer, { type: 'bearer' })
      .set('Idempotency-Key', randomUUID());
    expect(paid.status).toBe(201);
    expect(paid.body.data.status).toBe('CONFIRMED');
    expect(await balance()).toBe(500000);
  });
});
