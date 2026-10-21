const prisma = require('../../config/prisma');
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
      await assertBuyerEligible(
        { ...buyer, roles: getUserRoleNames(buyer) },
        plan.totalAmount,
        auction.currency,
        config
      );
      for (const entry of plan.entries) {
        const { bid } = entry;
        if (
          !bid.asset ||
          bid.asset.ownerId !== bid.bidderId ||
          bid.bidderId === auth.userId ||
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
        await assertSellerEligible({ ...bid.bidder, roles: getUserRoleNames(bid.bidder) }, config);
        await assertNoScheduleConflict(bid.asset, entry, tx, entry.quantity, entry.quantityPeriods);
      }
      await assertAllocationCapacity(tx, plan.entries);
      return {
        previewOnly: true,
        canConfirm: false,
        auctionId: id,
        fulfillmentMode: 'MULTI_SELLER',
        currency: auction.currency,
        totalAmount: plan.totalAmount.toNumber(),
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
          offerSnapshot: entry.bid.offerSnapshot || null
        }))
      };
    },
    { isolationLevel: 'RepeatableRead', timeout: 15000 }
  );
}

module.exports = { preview };
