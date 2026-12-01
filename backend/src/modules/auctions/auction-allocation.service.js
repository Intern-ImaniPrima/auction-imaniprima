const prisma = require('../../config/prisma');
const { assertTrackingSupply } = require('../tracking/tracking-policy');
const HttpError = require('../../utils/http-error');
const configService = require('../marketplace-config/marketplace-config.service');
const {
  assertBuyerEligible,
  assertSellerEligible
} = require('../marketplace-config/marketplace-policy.service');
const { getUserRoleNames } = require('../auth/auth.serializer');
const { assertNoScheduleConflict } = require('../bids/bid.service');
const { assertAllocationCapacity } = require('../availabilities/inventory-capacity');
const { allocationPlan, allocationPreviewSchema } = require('./reverse-allocation');
const { AUCTION_STATUSES } = require('../../constants/auctions');
const { BID_STATUSES } = require('../../constants/bids');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const { ORDER_STATUSES } = require('../../constants/orders');
const { ORDER_TIMELINE_EVENT_TYPES } = require('../../constants/order-timeline');
const { PAYMENT_TARGET_TYPES } = require('../../constants/payments');
const { SERVICE_REQUEST_STATUSES } = require('../../constants/service-requests');
const { withAuctionLock } = require('../../utils/transaction-lock');
const auditLogService = require('../audit-logs/audit-log.service');
const { reserveReverseOfferRange } = require('../availabilities/availability-reservation.service');
const {
  assertBookingActors,
  assertListingCommitment
} = require('../marketplace-config/booking-eligibility.service');
const notificationService = require('../notifications/notification.service');
const { ORDER_GROUP_REFERENCE } = require('../order-groups/order-group-lifecycle');
const { buildOrderSpecificationSnapshot } = require('../orders/order-specification.service');
const { assertRequestCategory } = require('../service-requests/service-request-category.service');
const { auctionInclude } = require('./auction.serializer');
const { offerDeposit } = require('../bids/reverse-offer');
const { Prisma } = require('@prisma/client');
const { buildOrderData, createAuctionOrderPaymentDeadline } = require('./auction.service');

// Every chosen offer must still come from an active Seller with an asset in the requested category.
function assertEntryEligible(entry, auction, buyerId) {
  const { bid } = entry;
  if (
    !bid.asset ||
    bid.asset.ownerId !== bid.bidderId ||
    bid.bidderId === buyerId ||
    !['ACTIVE', 'INVENTORY'].includes(bid.asset.status) ||
    bid.asset.categoryId !== auction.serviceRequest.categoryId ||
    bid.asset.category?.status !== 'ACTIVE' ||
    bid.bidder?.status !== 'ACTIVE' ||
    bid.currency !== auction.currency
  ) {
    throw new HttpError(
      409,
      'Seller, aset, kategori atau mata uang penawaran tidak lagi memenuhi kebutuhan.'
    );
  }
}

function describeIssues(issues) {
  if (issues.some((issue) => issue.code === 'QUANTITY_SHORTAGE'))
    return 'Alokasi belum memenuhi jumlah minimum kebutuhan. Tambah penawaran atau unit sebelum mengonfirmasi.';
  if (issues.some((issue) => issue.code === 'QUANTITY_EXCESS'))
    return 'Alokasi melebihi jumlah maksimum kebutuhan. Kurangi unit sebelum mengonfirmasi.';
  return 'Total alokasi melebihi anggaran kebutuhan. Pilih kombinasi yang lebih hemat.';
}

async function preview(id, auth, payload) {
  const parsed = allocationPreviewSchema.safeParse(payload);
  if (!parsed.success) throw new HttpError(400, 'Pilih 1-20 penawaran unik dengan jumlah unit yang valid.');
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const auction = await tx.auction.findUnique({
        where: { id },
        include: { serviceRequest: { include: { category: true } } }
      });
      if (!auction) throw new HttpError(404, 'Lelang tidak ditemukan.');
      if (auction.creatorId !== auth.userId || !auth.roles.includes('BUYER'))
        throw new HttpError(403, 'Hanya Buyer pemilik kebutuhan yang dapat menyusun alokasi.');
      if (
        !['OPEN', 'SCHEDULED'].includes(auction.status) ||
        auction.serviceRequest?.status !== 'ON_AUCTION'
      ) {
        throw new HttpError(409, 'Kebutuhan tidak lagi terbuka untuk alokasi.');
      }
      if (auction.serviceRequest.category?.status !== 'ACTIVE')
        throw new HttpError(409, 'Kategori kebutuhan tidak lagi aktif.');
      const bids = await tx.bid.findMany({
        where: {
          auctionId: id,
          id: { in: parsed.data.allocations.map((entry) => entry.bidId) }
        },
        include: {
          asset: { include: { category: true } },
          bidder: { include: { roles: { include: { role: true } } } }
        }
      });
      const plan = allocationPlan(auction, parsed.data.allocations, bids);
      const config =
        (await tx.marketplaceConfig.findFirst({ orderBy: { createdAt: 'asc' } })) ||
        configService.DEFAULT_CONFIG;
      if (!config) throw new HttpError(503, 'Konfigurasi marketplace belum tersedia.');
      const buyer = await tx.user.findUnique({
        where: { id: auth.userId },
        include: { roles: { include: { role: true } } }
      });
      if (!buyer || buyer.status !== 'ACTIVE') throw new HttpError(409, 'Akun Buyer tidak lagi aktif.');
      const depositAmount = plan.entries.reduce(
        (sum, entry) => sum.add(offerDeposit(entry.bid, entry.quantity)),
        new Prisma.Decimal(0)
      );
      await assertBuyerEligible(
        { ...buyer, roles: getUserRoleNames(buyer) },
        plan.totalAmount.add(depositAmount),
        auction.currency,
        config
      );
      for (const entry of plan.entries) {
        const { bid } = entry;
        assertEntryEligible(entry, auction, auth.userId);
        await assertSellerEligible({ ...bid.bidder, roles: getUserRoleNames(bid.bidder) }, config);
        await assertNoScheduleConflict(bid.asset, entry, tx, entry.quantity, entry.quantityPeriods);
      }
      await assertAllocationCapacity(tx, plan.entries);
      return {
        previewOnly: true,
        canConfirm: plan.issues.length === 0,
        auctionId: id,
        fulfillmentMode: 'MULTI_SELLER',
        currency: auction.currency,
        totalAmount: plan.totalAmount.toNumber(),
        depositAmount: depositAmount.toNumber(),
        complete: plan.complete,
        withinBudget: plan.withinBudget,
        issues: plan.issues,
        coverage: plan.coverage,
        bookingStartAt: plan.startAt,
        bookingEndAt: plan.endAt,
        scheduleAdjusted:
          +plan.startAt !== +auction.serviceRequest.startAt || +plan.endAt !== +auction.serviceRequest.endAt,
        allocations: plan.entries.map((entry) => ({
          bidId: entry.bid.id,
          seller: { id: entry.bid.bidder.id, name: entry.bid.bidder.name },
          asset: { id: entry.bid.asset.id, name: entry.bid.asset.name },
          quantity: entry.quantity,
          ...(entry.quantityPeriods ? { quantityPeriods: entry.quantityPeriods } : {}),
          priceBasis: entry.priceBasis,
          unitOfferAmount: entry.bid.unitOfferAmount == null ? null : Number(entry.bid.unitOfferAmount),
          amount: entry.amount.toNumber(),
          depositAmount: offerDeposit(entry.bid, entry.quantity).toNumber(),
          offerSnapshot: entry.bid.offerSnapshot || null
        }))
      };
    },
    { isolationLevel: 'RepeatableRead', timeout: 15000 }
  );
}

// Awards the Buyer's chosen combination in one transaction: every offer is revalidated and reserved,
// one order per Seller is created under a single group, and the group waits for one payment.
// Any refusal (stale offer, taken schedule, KYC, incomplete or over-budget mix) awards nothing.
async function confirm(id, auth, payload) {
  const parsed = allocationPreviewSchema.safeParse(payload);
  if (!parsed.success) throw new HttpError(400, 'Pilih 1-20 penawaran unik dengan jumlah unit yang valid.');
  return withAuctionLock(prisma, id, async (tx) => {
    const now = new Date();
    const auction = await tx.auction.findUnique({ where: { id }, include: auctionInclude });
    if (!auction) throw new HttpError(404, 'Lelang tidak ditemukan.');
    if (auction.creatorId !== auth.userId || !auth.roles.includes('BUYER'))
      throw new HttpError(403, 'Hanya Buyer pemilik kebutuhan yang dapat mengonfirmasi alokasi.');
    if (auction.orders.length || auction.orderGroup)
      throw new HttpError(409, 'Pemenang kebutuhan ini sudah dipilih.');
    if (
      ![AUCTION_STATUSES.SCHEDULED, AUCTION_STATUSES.OPEN].includes(auction.status) ||
      auction.serviceRequest?.status !== SERVICE_REQUEST_STATUSES.ON_AUCTION
    ) {
      throw new HttpError(409, 'Kebutuhan tidak lagi terbuka untuk alokasi.');
    }
    await assertRequestCategory(tx, auction.serviceRequest.categoryId, 409);

    const bids = await tx.bid.findMany({
      where: { auctionId: id, id: { in: parsed.data.allocations.map((entry) => entry.bidId) } },
      include: {
        asset: auctionInclude.asset,
        bidder: { include: { roles: { include: { role: true } } } }
      }
    });
    const plan = allocationPlan(auction, parsed.data.allocations, bids);
    if (plan.issues.length) throw new HttpError(409, describeIssues(plan.issues));

    // Lock every resource in one fixed order so two overlapping awards cannot deadlock.
    const entries = [...plan.entries].sort((a, b) => a.bid.asset.id.localeCompare(b.bid.asset.id));
    for (const entry of entries) {
      assertEntryEligible(entry, auction, auth.userId);
      await assertListingCommitment(tx, entry.bid.asset.id, true);
    }
    // KYC follows everything the Buyer will be charged: every share plus every deposit.
    const charged = entries.reduce(
      (sum, entry) => sum.add(offerDeposit(entry.bid, entry.quantity)),
      plan.totalAmount
    );
    for (const entry of entries) {
      await assertBookingActors(tx, auction.creatorId, entry.bid.bidderId, charged, auction.currency);
    }
    await assertAllocationCapacity(tx, entries);

    const reserved = [];
    for (const entry of entries) {
      await assertTrackingSupply(tx, entry.bid.asset, entry.bid.offerSnapshot?.trackingMode ?? null);
      const availability = await reserveReverseOfferRange(
        tx,
        entry.bid.asset,
        entry.startAt,
        entry.endAt,
        entry.bid.currency,
        entry.quantity,
        entry.quantityPeriods
      );
      reserved.push({ entry, availability });
    }

    const closedAuction = await tx.auction.updateMany({
      where: { id, status: { in: [AUCTION_STATUSES.SCHEDULED, AUCTION_STATUSES.OPEN] } },
      data: { status: AUCTION_STATUSES.CLOSED, closedAt: now }
    });
    if (closedAuction.count !== 1) throw new HttpError(409, 'Pemenang kebutuhan ini sudah dipilih.');
    const closedRequest = await tx.serviceRequest.updateMany({
      where: {
        id: auction.serviceRequestId,
        status: SERVICE_REQUEST_STATUSES.ON_AUCTION,
        updatedAt: auction.serviceRequest.updatedAt
      },
      data: { status: SERVICE_REQUEST_STATUSES.CLOSED, closedAt: now }
    });
    if (closedRequest.count !== 1) throw new HttpError(409, 'Kebutuhan berubah saat alokasi dikonfirmasi.');

    const chosenIds = entries.map((entry) => entry.bid.id);
    await tx.bid.updateMany({
      where: { auctionId: id, status: BID_STATUSES.ACTIVE, id: { notIn: chosenIds } },
      data: { status: BID_STATUSES.REJECTED }
    });
    const won = await tx.bid.updateMany({
      where: { id: { in: chosenIds }, status: BID_STATUSES.ACTIVE },
      data: { status: BID_STATUSES.WINNING }
    });
    if (won.count !== chosenIds.length) throw new HttpError(409, 'Salah satu penawaran berubah. Muat ulang.');

    // The Buyer pays before the deadline and before any Seller's unit is first occupied.
    const paymentExpiresAt = new Date(
      Math.min(
        +createAuctionOrderPaymentDeadline(now),
        ...reserved.map(({ entry, availability }) => +(availability.occupiedStartAt || entry.startAt))
      )
    );
    const group = await tx.orderGroup.create({
      data: {
        auctionId: id,
        serviceRequestId: auction.serviceRequestId,
        buyerId: auction.creatorId,
        totalAmount: plan.totalAmount,
        currency: auction.currency,
        bookingStartAt: plan.startAt,
        bookingEndAt: plan.endAt,
        paymentExpiresAt
      }
    });

    const orders = [];
    for (const { entry, availability } of reserved) {
      const { bid } = entry;
      const order = await tx.order.create({
        data: {
          ...buildOrderData(auction, bid, availability.id, paymentExpiresAt),
          orderGroupId: group.id,
          quantity: entry.quantity,
          unitPriceAmount: entry.amount,
          amount: entry.amount,
          depositAmount: offerDeposit(bid, entry.quantity),
          specificationSnapshot: buildOrderSpecificationSnapshot({
            listing: bid.asset,
            serviceRequest: auction.serviceRequest,
            availability,
            offer: bid.offerSnapshot
              ? {
                  ...bid.offerSnapshot,
                  notes: bid.notes,
                  startAt: bid.offeredStartAt?.toISOString(),
                  endAt: bid.offeredEndAt?.toISOString()
                }
              : null,
            capturedAt: now
          }),
          timeline: {
            create: {
              targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
              eventType: ORDER_TIMELINE_EVENT_TYPES.CREATED,
              fromStatus: null,
              toStatus: ORDER_STATUSES.PENDING_PAYMENT,
              actorId: auth.userId,
              title: 'Pesanan kelompok dibuat',
              message: `Buyer memilih ${entry.quantity} unit dari penawaran ini sebagai bagian alokasi beberapa Seller.`,
              metadata: {
                auctionId: id,
                orderGroupId: group.id,
                winningBidId: bid.id,
                allocatedQuantity: entry.quantity,
                priceBasis: entry.priceBasis,
                paymentExpiresAt: paymentExpiresAt.toISOString()
              }
            }
          }
        }
      });
      orders.push(order);
    }

    const totalPayable = Number(charged);
    const totalRent = plan.totalAmount.toNumber();
    const totalDeposit = Math.max(0, Number((totalPayable - totalRent).toFixed(2)));
    const depositNote = totalDeposit > 0 ? ` (termasuk deposit ${auction.currency} ${totalDeposit})` : '';
    const chosenSellers = new Set(orders.map((order) => order.vendorId));
    const otherBidders = await tx.bid.findMany({
      where: { auctionId: id, bidderId: { notIn: [...chosenSellers] } },
      select: { bidderId: true },
      distinct: ['bidderId']
    });
    await notificationService.createManyForUsers(tx, [
      {
        userId: auction.creatorId,
        type: NOTIFICATION_TYPES.AUCTION_WINNER_SELECTED,
        title: 'Alokasi dikonfirmasi',
        message: `${orders.length} Seller dipilih untuk ${auction.title}. Bayar ${auction.currency} ${totalPayable}${depositNote} sekaligus sebelum batas waktu.`,
        referenceType: ORDER_GROUP_REFERENCE,
        referenceId: group.id
      },
      ...orders.map((order) => ({
        userId: order.vendorId,
        type: NOTIFICATION_TYPES.AUCTION_WINNER_SELECTED,
        title: 'Penawaran Anda dipilih',
        message: `Buyer memilih ${order.quantity} unit dari penawaran Anda untuk ${auction.title}. Pesanan aktif setelah Buyer membayar seluruh alokasi.`,
        referenceType: order.orderType,
        referenceId: order.id
      })),
      ...otherBidders.map(({ bidderId }) => ({
        userId: bidderId,
        type: NOTIFICATION_TYPES.AUCTION_CLOSED,
        title: 'Penawaran tidak dipilih',
        message: `Buyer sudah memilih Seller lain untuk ${auction.title}. Terima kasih atas penawaran Anda.`,
        referenceType: 'AUCTION',
        referenceId: id
      }))
    ]);
    await auditLogService.create(
      {
        actorId: auth.userId,
        actorRole: 'BUYER',
        action: 'REVERSE_ALLOCATION_CONFIRMED',
        entityType: 'OrderGroup',
        entityId: group.id,
        statusCode: 201,
        metadata: {
          auctionId: id,
          totalAmount: totalRent,
          totalDeposit,
          totalPayable,
          currency: auction.currency,
          allocations: orders.map((order) => ({
            orderId: order.id,
            bidId: order.winningBidId,
            vendorId: order.vendorId,
            quantity: order.quantity,
            amount: Number(order.amount)
          }))
        }
      },
      tx
    );
    return { orderGroupId: group.id, orderIds: orders.map((order) => order.id) };
  });
}

module.exports = { confirm, preview };
