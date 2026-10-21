const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const dotenv = require('dotenv');

// Only synthetic, owned fixtures in the integration database; never run against user orders.
const root = path.resolve(__dirname, '../..');
const local = dotenv.parse(fs.readFileSync(path.join(root, '.env.uat')));
if (
  local.COMPOSE_PROJECT_NAME !== 'auction_imaniprima_uat' ||
  local.POSTGRES_DB !== 'auction_imaniprima_uat' ||
  local.POSTGRES_USER !== 'auction_uat' ||
  local.POSTGRES_PORT !== '5435' ||
  !local.POSTGRES_PASSWORD
)
  throw new Error('Dedicated local integration configuration required');
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = `postgresql://auction_uat:${encodeURIComponent(local.POSTGRES_PASSWORD)}@127.0.0.1:5435/auction_imaniprima_integration?schema=public`;
process.env.STORAGE_PROVIDER = 'local';
process.env.UPLOAD_ROOT = path.join(root, 'backend/test-results/business-flow-audit-uploads');
const config = require('../src/modules/marketplace-config/marketplace-config.service');
let policy = {};
config.ensureConfig = async () => policy;
const prisma = require('../src/config/prisma');
const rentals = require('../src/modules/rentals/rental.service');
const catalog = require('../src/modules/rentals/rental-catalog.service');
const assets = require('../src/modules/assets/asset.service');
const categories = require('../src/modules/categories/category.service');
const bids = require('../src/modules/bids/bid.service');
const auctions = require('../src/modules/auctions/auction.service');
const wallets = require('../src/modules/wallets/wallet.service');
const payments = require('../src/modules/payments/payment.service');
const orders = require('../src/modules/orders/order.service');
const notifications = require('../src/modules/notifications/notification.service');
const members = require('../src/modules/members/member.service');
const fixtures = [];
const observations = [];
const basePolicy = {
  sellerKybRequired: false,
  buyerKycRequired: false,
  buyerKycThresholdAmount: null,
  defaultCurrency: 'IDR',
  listingApprovalRequired: false,
  paymentSimulationMode: 'WALLET'
};
const auth = (id, role = 'BUYER') => ({ userId: id, roles: [role] });
const identity = (id, role = 'BUYER', verificationStatus = 'VERIFIED') => ({
  id,
  roles: [role],
  verificationStatus,
  status: 'ACTIVE'
});

async function fixture() {
  policy = { ...basePolicy };
  const f = {
    buyer: randomUUID(),
    seller: randomUUID(),
    admin: randomUUID(),
    asset: randomUUID(),
    category: randomUUID(),
    extraCategories: []
  };
  fixtures.push(f);
  for (const [id, role] of [
    [f.buyer, 'BUYER'],
    [f.seller, 'VENDOR'],
    [f.admin, 'ADMIN']
  ]) {
    const record = await prisma.role.findUniqueOrThrow({ where: { name: role } });
    await prisma.user.create({
      data: {
        id,
        name: 'Exploratory audit synthetic identity',
        email: `${id}@example.test`,
        passwordHash: 'non-login-audit-fixture',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        roles: { create: { roleId: record.id } }
      }
    });
  }
  await prisma.category.create({
    data: {
      id: f.category,
      name: 'Audit generic category',
      slug: `audit-${f.category}`,
      durationUnit: 'hour',
      status: 'ACTIVE'
    }
  });
  await prisma.asset.create({
    data: {
      id: f.asset,
      ownerId: f.seller,
      categoryId: f.category,
      name: `Audit resource ${f.asset}`,
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Jakarta',
      metadata: { rentalPricing: { unitPriceAmount: 800000, currency: 'IDR' } }
    }
  });
  f.slot = await prisma.assetAvailability.create({
    data: {
      assetId: f.asset,
      status: 'AVAILABLE',
      startAt: new Date('2099-10-01'),
      endAt: new Date('2100-01-01'),
      priceAmount: 800000,
      currency: 'IDR'
    }
  });
  return f;
}

async function outcome(action) {
  try {
    return { accepted: true, value: await action() };
  } catch (error) {
    if (!error.statusCode) throw error;
    return { accepted: false, statusCode: error.statusCode, message: error.message };
  }
}
function observe(id, title, expected, actual, healthy) {
  observations.push({ id, title, expected, actual, status: healthy ? 'OK' : 'ANOMALY' });
  process.stdout.write(`${healthy ? 'OK' : 'ANOMALY'} ${id}: ${title}\n`);
}
const book = (f, startAt = new Date('2099-10-20T02:00Z'), endAt = new Date('2099-10-20T05:00Z')) =>
  rentals.create(auth(f.buyer), identity(f.buyer), { availabilityId: f.slot.id, startAt, endAt });
async function proposal(f) {
  const request = await prisma.serviceRequest.create({
    data: {
      buyerId: f.buyer,
      categoryId: f.category,
      requestType: 'OTHER',
      title: 'Synthetic audit procurement',
      status: 'ON_AUCTION',
      startAt: new Date('2099-10-20T02:00Z'),
      endAt: new Date('2099-10-20T05:00Z'),
      maxBudget: 9000000
    }
  });
  const auction = await prisma.auction.create({
    data: {
      creatorId: f.buyer,
      serviceRequestId: request.id,
      title: request.title,
      auctionType: 'REVERSE',
      status: 'OPEN',
      startAt: new Date(Date.now() - 60000),
      endAt: new Date(Date.now() + 86400000),
      startingPrice: 9000000
    }
  });
  const bid = await bids.create(auth(f.seller, 'VENDOR'), identity(f.seller, 'VENDOR'), {
    auctionId: auction.id,
    assetId: f.asset,
    amount: 2400000,
    currency: 'IDR'
  });
  return { auction, bid };
}

async function cleanup() {
  for (const f of fixtures) {
    const ids = [f.buyer, f.seller, f.admin];
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
    await prisma.walletTransaction.deleteMany({ where: { userId: { in: ids } } });
    await prisma.idempotencyRecord.deleteMany({ where: { userId: { in: ids } } });
    await prisma.payment.deleteMany({ where: { payerId: f.buyer } });
    await prisma.orderTimelineEvent.deleteMany({
      where: { OR: [{ rentalOrder: { assetId: f.asset } }, { order: { assetId: f.asset } }] }
    });
    await prisma.order.deleteMany({ where: { assetId: f.asset } });
    await prisma.rentalOrder.deleteMany({ where: { assetId: f.asset } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.bid.deleteMany({ where: { bidderId: f.seller } });
    await prisma.auction.deleteMany({ where: { creatorId: f.buyer } });
    await prisma.serviceRequest.deleteMany({ where: { buyerId: f.buyer } });
    await prisma.asset.deleteMany({ where: { id: f.asset } });
    await prisma.category.deleteMany({ where: { id: { in: [f.category, ...f.extraCategories] } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
}

async function main() {
  if (new URL(process.env.DATABASE_URL).pathname !== '/auction_imaniprima_integration')
    throw new Error('Unsafe database');
  try {
    const baseline = await fixture();
    const normal = await book(baseline);
    observe(
      'BASE',
      'Normal direct rental: 3 hours at 800000/hour',
      2400000,
      normal.priceAmount,
      normal.priceAmount === 2400000
    );

    const suspended = await fixture();
    await prisma.user.update({ where: { id: suspended.seller }, data: { status: 'SUSPENDED' } });
    const visible = await catalog.list(auth(suspended.buyer), { q: suspended.asset });
    const suspendedBooking = await outcome(() => book(suspended));
    observe(
      'S01',
      'Suspended Seller receives a new direct booking',
      'hidden from catalog and booking rejected',
      {
        catalogContainsListing: visible.items.some((item) => item.asset.id === suspended.asset),
        bookingAccepted: suspendedBooking.accepted
      },
      !visible.items.length && !suspendedBooking.accepted
    );

    const reverse = await fixture();
    const submitted = await proposal(reverse);
    await prisma.user.update({ where: { id: reverse.seller }, data: { status: 'SUSPENDED' } });
    const awarded = await outcome(() =>
      auctions.selectWinner(submitted.auction.id, auth(reverse.buyer), submitted.bid.id)
    );
    observe(
      'S02',
      'Reverse award after Seller suspension',
      'reject before creating order/reserving supply',
      { accepted: awarded.accepted, orders: await prisma.order.count({ where: { assetId: reverse.asset } }) },
      !awarded.accepted
    );

    const compliance = await fixture();
    const pending = await proposal(compliance);
    await prisma.user.update({ where: { id: compliance.buyer }, data: { verificationStatus: 'UNVERIFIED' } });
    policy.buyerKycThresholdAmount = 2400000;
    const gated = await outcome(() =>
      auctions.selectWinner(pending.auction.id, auth(compliance.buyer), pending.bid.id)
    );
    let payment;
    if (gated.accepted)
      payment = await outcome(() =>
        payments.create(
          auth(compliance.buyer),
          identity(compliance.buyer, 'BUYER', 'UNVERIFIED'),
          { targetType: 'AUCTION_ORDER', targetId: gated.value.order.id },
          randomUUID()
        )
      );
    observe(
      'C01',
      'KYC changed at award locks supply before discovering Buyer cannot pay',
      'reject award before reservation when Buyer is gated',
      {
        awardAccepted: gated.accepted,
        paymentRejected: payment ? !payment.accepted : null,
        paymentStatus: payment?.statusCode
      },
      !gated.accepted
    );

    const kyb = await fixture();
    await prisma.user.update({ where: { id: kyb.seller }, data: { verificationStatus: 'UNVERIFIED' } });
    policy.sellerKybRequired = true;
    const kybProfile = await members.profile(kyb.seller, {});
    const kybCatalog = await catalog.list(auth(kyb.buyer), { q: kyb.asset });
    const kybBooking = await outcome(() => book(kyb));
    observe(
      'C02',
      'Unverified Seller with KYB required is hidden in profile but bookable elsewhere',
      'same eligibility policy at profile/catalog/booking',
      {
        profileListings: kybProfile.listings.meta.total,
        catalogListings: kybCatalog.meta.total,
        bookingAccepted: kybBooking.accepted
      },
      kybProfile.listings.meta.total === kybCatalog.meta.total && !kybBooking.accepted
    );

    const unit = await fixture();
    const changed = await outcome(() =>
      categories.update(unit.category, auth(unit.admin, 'ADMIN'), { durationUnit: 'day' })
    );
    const afterUnitChange = changed.accepted ? await book(unit) : null;
    observe(
      'P01',
      'Changing category unit reinterprets existing published rates',
      'reject unsafe change or migrate/version existing rates explicitly',
      {
        updateAccepted: changed.accepted,
        oldRate: '800000/hour',
        newOrderUnit: afterUnitChange?.durationUnit,
        newOrderTotal: afterUnitChange?.priceAmount,
        originalThreeHourTotal: 2400000
      },
      !changed.accepted
    );

    const moved = await fixture();
    const dayCategory = await prisma.category.create({
      data: {
        name: 'Audit daily category',
        slug: `audit-day-${moved.asset}`,
        durationUnit: 'day',
        status: 'ACTIVE'
      }
    });
    moved.extraCategories.push(dayCategory.id);
    const movedAsset = await outcome(() =>
      assets.update(moved.asset, auth(moved.seller, 'VENDOR'), identity(moved.seller, 'VENDOR'), {
        categoryId: dayCategory.id
      })
    );
    const afterMove = movedAsset.accepted ? await book(moved) : null;
    observe(
      'P02',
      'Changing listing category silently reuses hourly availability as daily tariff',
      'require explicit rate/calendar handling when changing duration unit',
      {
        updateAccepted: movedAsset.accepted,
        newOrderUnit: afterMove?.durationUnit,
        newOrderTotal: afterMove?.priceAmount,
        originalThreeHourTotal: 2400000
      },
      !movedAsset.accepted
    );

    const elapsed = await fixture();
    const starts = new Date(Date.now() + 2500);
    const ends = new Date(+starts + 2000);
    await prisma.assetAvailability.update({
      where: { id: elapsed.slot.id },
      data: {
        startAt: new Date(+starts - 1000),
        endAt: new Date(+ends + 60000)
      }
    });
    const short = await book(elapsed, starts, ends);
    await wallets.topUp(auth(elapsed.buyer), { amount: short.priceAmount, currency: 'IDR' }, randomUUID());
    await delay(Math.max(0, +ends - Date.now()) + 200);
    const paid = await outcome(() =>
      payments.create(
        auth(elapsed.buyer),
        identity(elapsed.buyer),
        { targetType: 'RENTAL_ORDER', targetId: short.id },
        randomUUID()
      )
    );
    observe(
      'T01',
      'Pending order can be paid after its service interval already ended',
      'payment rejected without wallet debit',
      {
        serviceAlreadyEnded: +ends < Date.now(),
        paymentAccepted: paid.accepted,
        paymentDeadlineAfterService: Date.parse(short.paymentExpiresAt) > +ends
      },
      !paid.accepted
    );

    const fragmented = await fixture();
    const released = await book(fragmented);
    await rentals.cancel(released.id, auth(fragmented.buyer));
    const windows = await prisma.assetAvailability.findMany({
      where: { assetId: fragmented.asset, status: 'AVAILABLE' }
    });
    const recombinedAttempts = [];
    for (const window of windows)
      recombinedAttempts.push(
        await outcome(() =>
          rentals.create(auth(fragmented.buyer), identity(fragmented.buyer), {
            availabilityId: window.id,
            startAt: new Date('2099-10-20T01:00Z'),
            endAt: new Date('2099-10-20T06:00Z')
          })
        )
      );
    observe(
      'F01',
      'Cancel releases supply but artificial fragment boundaries prevent a new continuous booking',
      'same-rate continuous free interval is bookable again after cancellation',
      {
        freeFragments: windows.length,
        allWindowsSameRate: windows.every((item) => Number(item.priceAmount) === 800000),
        widerBookingAccepted: recombinedAttempts.some((item) => item.accepted)
      },
      recombinedAttempts.some((item) => item.accepted)
    );

    for (const kind of ['direct', 'reverse']) {
      const cancelled = await fixture();
      let order;
      if (kind === 'direct') order = await book(cancelled);
      else {
        const offer = await proposal(cancelled);
        const award = await auctions.selectWinner(offer.auction.id, auth(cancelled.buyer), offer.bid.id);
        order = award.order;
      }
      const targetType = kind === 'direct' ? 'RENTAL_ORDER' : 'AUCTION_ORDER';
      await wallets.topUp(auth(cancelled.buyer), { amount: 2400000, currency: 'IDR' }, randomUUID());
      await payments.create(
        auth(cancelled.buyer),
        identity(cancelled.buyer),
        { targetType, targetId: order.id },
        randomUUID()
      );
      const unilateral = await outcome(() =>
        kind === 'direct'
          ? rentals.cancel(order.id, auth(cancelled.seller, 'VENDOR'))
          : orders.cancel(order.id, auth(cancelled.seller, 'VENDOR'))
      );
      const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: cancelled.buyer } });
      observe(
        `X-${kind}`,
        `Seller can cancel a paid ${kind} order without a reason or money recovery`,
        'no unannounced post-payment Seller rejection; explicit cancellation policy required',
        {
          cancellationAccepted: unilateral.accepted,
          orderStatus: unilateral.value?.status,
          buyerWalletBalance: Number(wallet.balance),
          successfulPayments: await prisma.payment.count({
            where: { payerId: cancelled.buyer, status: 'SUCCEEDED' }
          })
        },
        !unilateral.accepted
      );
    }

    const inbox = await fixture();
    const timestamp = Date.now();
    await prisma.notification.createMany({
      data: Array.from({ length: 61 }, (_, index) => ({
        userId: inbox.buyer,
        type: 'PAYMENT_SUCCEEDED',
        title: `Audit notification ${index}`,
        message: 'Synthetic audit only',
        createdAt: new Date(timestamp - index * 1000),
        readAt: index < 50 ? new Date(timestamp) : null
      }))
    });
    const first = await notifications.listMine(auth(inbox.buyer), { limit: 50 });
    const second = await notifications.listMine(auth(inbox.buyer), { limit: 50, page: 2 });
    const unread = await notifications.listMine(auth(inbox.buyer), { limit: 50, read: 'UNREAD' });
    observe(
      'N01',
      'Notification page derives all-read state from first 50 items only',
      'all notifications reachable and unread count not limited to loaded page',
      {
        total: first.meta.total,
        firstPageItems: first.items.length,
        firstPageUnread: first.items.filter((item) => !item.readAt).length,
        actualUnread: unread.meta.total
      },
      first.counts.all === 61 &&
        first.counts.unread === 11 &&
        first.counts.read === 50 &&
        unread.items.length === 11 &&
        second.items.length === 11 &&
        new Set([...first.items, ...second.items].map((item) => item.id)).size === 61
    );

    const archived = await fixture();
    await categories.archive(archived.category, auth(archived.admin, 'ADMIN'));
    const archivedProfile = await members.profile(archived.seller, {});
    const archivedCatalog = await catalog.list(auth(archived.buyer), { q: archived.asset });
    observe(
      'D01',
      'Archived category visibility differs between Seller profile and rental catalog',
      'consistent documented treatment of existing listings',
      { profileListings: archivedProfile.listings.meta.total, catalogListings: archivedCatalog.meta.total },
      archivedProfile.listings.meta.total === archivedCatalog.meta.total
    );
  } finally {
    await cleanup();
    await prisma.$disconnect();
  }
  const report = {
    scope: 'Synthetic integration database only; no user-order writes',
    recordedAt: new Date().toISOString(),
    observations,
    anomalies: observations.filter((item) => item.status === 'ANOMALY').length,
    cleanupCompleted: true
  };
  const directory = path.join(root, 'backend/test-results/business-flow-audit');
  fs.mkdirSync(directory, { recursive: true });
  const filename = path.join(directory, `${Date.now()}.json`);
  fs.writeFileSync(filename, JSON.stringify(report, null, 2));
  process.stdout.write(`ANOMALIES=${report.anomalies} REPORT=${path.relative(root, filename)}\n`);
  process.exitCode = report.anomalies ? 2 : 0;
}
main().catch((error) => {
  process.stderr.write(
    `Audit stopped: ${error.message.replace(/postgresql:\/\/\S+/g, '[database URL redacted]')}\n`
  );
  process.exitCode = 1;
});
