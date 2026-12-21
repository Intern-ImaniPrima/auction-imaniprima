const prisma = require('../../config/prisma');
const { ASSET_STATUSES, AVAILABILITY_STATUSES } = require('../../constants/assets');
const { AUCTION_STATUSES, AUCTION_TYPES } = require('../../constants/auctions');
const { BID_STATUSES } = require('../../constants/bids');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const HttpError = require('../../utils/http-error');
const { withAuctionLock } = require('../../utils/transaction-lock');
const { isAdmin } = require('../../utils/authorization');
const {
  assertBuyerEligible,
  assertSellerEligible,
  resolveMarketplaceCurrency
} = require('../marketplace-config/marketplace-policy.service');
const notificationService = require('../notifications/notification.service');
const { bidAuctionInclude, bidInclude, serializeBid } = require('./bid.serializer');
const { buildOfferSnapshot, resolveOfferSchedule } = require('./reverse-offer');
const { assertOperatingRange } = require('../availabilities/operating-hours');
const { assertRequestCategory } = require('../service-requests/service-request-category.service');
const { quantityOf } = require('../../utils/rental-quantity');
const { assertInventoryCapacity } = require('../availabilities/inventory-capacity');
const { hasBuffer } = require('../availabilities/booking-buffer');
const { resolveBidQuote, resolveReverseQuantity, MULTI, PER_UNIT } = require('./reverse-quote');
const { assertTrackingSupply } = require('../tracking/tracking-policy');

const MIN_PRICE_INCREMENT = 0.01;

function toNumber(value) {
  return Number(value);
}

function formatMoney(value) {
  return value.toFixed(2);
}

function assertCanViewBid(auth, bid) {
  if (isAdmin(auth) || bid.bidderId === auth.userId || bid.auction.creatorId === auth.userId) {
    return;
  }

  throw new HttpError(403, 'Bid access is not allowed');
}

function assertCanWithdrawBid(auth, bid) {
  if (isAdmin(auth) || bid.bidderId === auth.userId) {
    return;
  }

  throw new HttpError(403, 'Bid withdrawal is not allowed');
}

function assertAuctionAcceptsBids(auction, now = new Date()) {
  if (auction.status !== AUCTION_STATUSES.OPEN) {
    throw new HttpError(409, 'Auction must be open before accepting bids');
  }

  if (auction.startAt > now) {
    throw new HttpError(409, 'Auction has not started yet');
  }

  if (auction.endAt <= now) {
    throw new HttpError(409, 'Auction window has already ended');
  }
}

async function assertBidderCanBid(auth, user, auction, amount, currency) {
  if (auction.creatorId === auth.userId) {
    throw new HttpError(409, 'Auction creator cannot bid on their own auction');
  }

  if (auction.auctionType === AUCTION_TYPES.FORWARD) {
    return assertBuyerEligible(user, amount, currency);
  }

  return assertSellerEligible(user);
}

function assertBidCurrency(currency, auction) {
  if (currency !== auction.currency) {
    throw new HttpError(400, 'Bid currency must match auction currency');
  }
}

function resolveBidStep(auction) {
  if (!auction.bidStepAmount) {
    return MIN_PRICE_INCREMENT;
  }

  return Math.max(toNumber(auction.bidStepAmount), MIN_PRICE_INCREMENT);
}

function assertForwardBidAmount(amount, auction, bestBid) {
  if (!bestBid) {
    const startingPrice = toNumber(auction.startingPrice);

    if (amount < startingPrice) {
      throw new HttpError(409, `Forward bid must be at least ${formatMoney(startingPrice)}`);
    }

    return;
  }

  const minimumAmount = toNumber(bestBid.amount) + resolveBidStep(auction);

  if (amount < minimumAmount) {
    throw new HttpError(409, `Forward bid must be at least ${formatMoney(minimumAmount)}`);
  }
}

function assertReverseBidAmount(amount, auction) {
  const ceiling = toNumber(auction.startingPrice);
  if (amount > ceiling) {
    throw new HttpError(
      409,
      `Harga penawaran tidak boleh melebihi anggaran ${auction.currency} ${formatMoney(ceiling)}.`
    );
  }
}

function assertBidAmount(payload, auction, bestBid) {
  const amount = toNumber(payload.amount);

  if (auction.auctionType === AUCTION_TYPES.FORWARD) {
    assertForwardBidAmount(amount, auction, bestBid);
    return;
  }

  assertReverseBidAmount(amount, auction);
}

function assertAssetMatchesServiceRequest(asset, serviceRequest) {
  if (!serviceRequest?.categoryId) {
    return;
  }

  if (asset.categoryId !== serviceRequest.categoryId) {
    throw new HttpError(409, 'Bid asset category must match service request category');
  }
}

async function assertNoScheduleConflict(asset, schedule, client, quantity = 1, quantityPeriods = null) {
  if (!schedule) return;
  if (quantityOf(asset.totalQuantity) > 1 || asset.inventoryPoolId || hasBuffer(asset) || quantityPeriods) {
    await assertInventoryCapacity(client, asset, schedule.startAt, schedule.endAt, quantity, quantityPeriods);
  } else {
    if (quantity !== 1) throw new HttpError(409, 'Jumlah unit melebihi stok listing.');
    const maintenance = await client.inventoryMaintenance.findFirst({
      where: {
        assetId: asset.id,
        status: 'ACTIVE',
        startAt: { lt: schedule.endAt },
        endAt: { gt: schedule.startAt }
      }
    });
    if (maintenance) throw new HttpError(409, 'Jadwal penawaran bertabrakan dengan maintenance.');
    const conflict = await client.assetAvailability.findFirst({
      where: {
        assetId: asset.id,
        OR: [
          {
            status: AVAILABILITY_STATUSES.RESERVED,
            occupiedStartAt: { lt: schedule.endAt },
            occupiedEndAt: { gt: schedule.startAt }
          },
          {
            status: AVAILABILITY_STATUSES.BLOCKED,
            startAt: { lt: schedule.endAt },
            endAt: { gt: schedule.startAt }
          }
        ]
      }
    });
    if (conflict)
      throw new HttpError(409, 'Jadwal penawaran bertabrakan dengan pesanan atau waktu yang diblokir.');
  }
  const calendar = await client.assetAvailability.findMany({
    where: {
      assetId: asset.id,
      status: AVAILABILITY_STATUSES.AVAILABLE,
      startAt: { lt: schedule.endAt },
      endAt: { gt: schedule.startAt }
    }
  });
  for (const slot of calendar) assertOperatingRange(slot.operatingHours, schedule.startAt, schedule.endAt);
}

async function getBidAssetForReverseAuction(auth, payload, auction, client = prisma) {
  if (auction.auctionType === AUCTION_TYPES.FORWARD) {
    if (payload.assetId) {
      throw new HttpError(400, 'Bid asset is only allowed for reverse auction');
    }

    return null;
  }

  if (!payload.assetId) {
    throw new HttpError(400, 'Pilih aset atau listing yang akan ditawarkan sebelum mengirim penawaran.');
  }

  const asset = await client.asset.findUnique({
    where: {
      id: payload.assetId
    },
    include: {
      attributeValues: {
        include: {
          categoryAttribute: {
            include: {
              attributeType: true
            }
          }
        }
      }
    }
  });

  if (!asset) {
    throw new HttpError(404, 'Asset not found');
  }

  if (asset.ownerId !== auth.userId) {
    throw new HttpError(403, 'Bid asset must belong to the bidding vendor');
  }

  if (![ASSET_STATUSES.ACTIVE, ASSET_STATUSES.INVENTORY].includes(asset.status)) {
    throw new HttpError(409, 'Bid asset must be active or internal inventory');
  }

  assertAssetMatchesServiceRequest(asset, auction.serviceRequest);
  await assertTrackingSupply(client, asset);

  return asset;
}

async function getAuctionForBid(auctionId, client = prisma) {
  const auction = await client.auction.findUnique({
    where: {
      id: auctionId
    },
    include: bidAuctionInclude
  });

  if (!auction) {
    throw new HttpError(404, 'Auction not found');
  }

  return auction;
}

async function getBestActiveBid(auction, client = prisma) {
  return client.bid.findFirst({
    where: {
      auctionId: auction.id,
      status: BID_STATUSES.ACTIVE
    },
    orderBy: {
      amount: auction.auctionType === AUCTION_TYPES.FORWARD ? 'desc' : 'asc'
    }
  });
}

async function create(auth, user, payload) {
  const auctionPreview = await getAuctionForBid(payload.auctionId);
  const requestedCurrency = payload.currency || auctionPreview.currency;
  assertAuctionAcceptsBids(auctionPreview);
  const marketplaceConfig = await assertBidderCanBid(
    auth,
    user,
    auctionPreview,
    payload.amount,
    requestedCurrency
  );
  const currency = await resolveMarketplaceCurrency(requestedCurrency, marketplaceConfig);
  assertBidCurrency(currency, auctionPreview);

  const bid = await withAuctionLock(prisma, payload.auctionId, async (tx) => {
    const auction = await getAuctionForBid(payload.auctionId, tx);
    assertAuctionAcceptsBids(auction);
    assertBidCurrency(currency, auction);

    if (auction.creatorId === auth.userId) {
      throw new HttpError(409, 'Auction creator cannot bid on their own auction');
    }

    if (auction.auctionType === AUCTION_TYPES.REVERSE) {
      await assertRequestCategory(tx, auction.serviceRequest?.categoryId, 409);
    }
    const bidAsset = await getBidAssetForReverseAuction(auth, payload, auction, tx);
    const schedule = resolveOfferSchedule(payload, auction);
    const { quantity, quantityPeriods } =
      auction.auctionType === AUCTION_TYPES.REVERSE
        ? resolveReverseQuantity(payload, auction, schedule)
        : { quantity: quantityOf(payload.quantity), quantityPeriods: null };
    if (
      auction.auctionType !== AUCTION_TYPES.REVERSE &&
      (quantity !== 1 || payload.quantityPeriods !== undefined)
    ) {
      throw new HttpError(400, 'Jumlah unit hanya didukung untuk sewa langsung dan lelang balik.');
    }
    const quote = resolveBidQuote(payload, auction, quantity);
    const offerSnapshot = buildOfferSnapshot(bidAsset, auction.serviceRequest, quantity);
    if (auction.serviceRequest?.requireMatchingSpecs) {
      const mismatches = offerSnapshot?.attributes.filter((attribute) => attribute.needsReview);
      if (!offerSnapshot || mismatches?.length) {
        const fields = mismatches?.map((attribute) => attribute.label).join(', ');
        throw new HttpError(422, `Buyer mewajibkan spesifikasi yang sesuai${fields ? `: ${fields}` : '.'}`);
      }
    }
    if (bidAsset) await assertNoScheduleConflict(bidAsset, schedule, tx, quantity, quantityPeriods);
    const bestBid = await getBestActiveBid(auction, tx);
    assertBidAmount(
      { amount: quote.priceBasis === PER_UNIT ? quote.unitOfferAmount : quote.amount },
      auction,
      bestBid
    );

    // One active offer per Seller per listing in a reverse request (business decision 2026-11-11,
    // mentor ratification pending): resubmitting for the same listing revises that offer. Offers
    // for the Seller's other listings stay active, because a multi-unit request may be fulfilled
    // by combining them. The previous offer is withdrawn in this same transaction, under the
    // auction lock, so concurrent submissions queue and a failed create leaves it untouched.
    const revisedBids =
      auction.auctionType === AUCTION_TYPES.REVERSE
        ? await tx.bid.findMany({
            where: {
              auctionId: auction.id,
              bidderId: auth.userId,
              assetId: bidAsset?.id || null,
              status: BID_STATUSES.ACTIVE
            },
            select: { id: true }
          })
        : [];
    if (revisedBids.length) {
      await tx.bid.updateMany({
        where: { id: { in: revisedBids.map((revised) => revised.id) } },
        data: { status: BID_STATUSES.WITHDRAWN, withdrawnAt: new Date() }
      });
    }
    const revised = revisedBids.length > 0;

    const createdBid = await tx.bid.create({
      data: {
        auctionId: auction.id,
        bidderId: auth.userId,
        assetId: bidAsset?.id || null,
        amount: quote.amount,
        ...(auction.serviceRequest?.fulfillmentMode === MULTI
          ? {
              priceBasis: quote.priceBasis,
              ...(quote.unitOfferAmount != null ? { unitOfferAmount: quote.unitOfferAmount } : {})
            }
          : {}),
        quantity,
        ...(quantityPeriods ? { quantityPeriods } : {}),
        currency,
        notes: payload.notes || null,
        ...(schedule ? { offeredStartAt: schedule.startAt, offeredEndAt: schedule.endAt } : {}),
        ...(offerSnapshot
          ? {
              offerSnapshot: {
                ...offerSnapshot,
                ...(auction.serviceRequest?.fulfillmentMode === MULTI
                  ? {
                      fulfillmentMode: MULTI,
                      priceBasis: quote.priceBasis,
                      unitOfferAmount: quote.unitOfferAmount ?? null,
                      offeredTotalAmount: quote.amount
                    }
                  : {}),
                ...(quantityPeriods
                  ? { quantityPeriods, requestedQuantityPeriods: auction.serviceRequest.quantityPeriods }
                  : {})
              }
            }
          : {})
      },
      include: bidInclude
    });

    await notificationService.createManyForUsers(tx, [
      {
        userId: auction.creatorId,
        type: NOTIFICATION_TYPES.BID_SUBMITTED,
        title: revised ? 'Penawaran direvisi' : 'Bid baru masuk',
        message: revised
          ? `Seller merevisi penawarannya menjadi ${createdBid.currency} ${toNumber(createdBid.amount)} untuk auction ${auction.title}.`
          : `Bid ${createdBid.currency} ${toNumber(createdBid.amount)} masuk untuk auction ${auction.title}.`,
        referenceType: 'AUCTION',
        referenceId: auction.id
      },
      {
        userId: createdBid.bidderId,
        type: NOTIFICATION_TYPES.BID_SUBMITTED,
        title: revised ? 'Penawaran berhasil direvisi' : 'Bid berhasil dikirim',
        message: revised
          ? `Penawaran Anda sekarang ${createdBid.currency} ${toNumber(createdBid.amount)} untuk auction ${auction.title}; penawaran sebelumnya diganti.`
          : `Bid ${createdBid.currency} ${toNumber(createdBid.amount)} berhasil dikirim untuk auction ${auction.title}.`,
        referenceType: 'AUCTION',
        referenceId: auction.id
      }
    ]);

    return { createdBid, revisedBidIds: revisedBids.map((previous) => previous.id) };
  });

  return { ...serializeBid(bid.createdBid, auth), revisedBidIds: bid.revisedBidIds };
}

async function list(query, auth) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = {};
  let auction = null;

  if (query.auctionId) {
    auction = await getAuctionForBid(query.auctionId);
    where.auctionId = auction.id;

    if (!isAdmin(auth) && auction.creatorId !== auth.userId) {
      where.bidderId = auth.userId;
    }
  } else if (!isAdmin(auth)) {
    where.bidderId = auth.userId;
  }

  if (query.status) {
    where.status = query.status;
  }

  const orderBy = auction
    ? [
        {
          amount: auction.auctionType === AUCTION_TYPES.FORWARD ? 'desc' : 'asc'
        },
        {
          submittedAt: 'asc'
        }
      ]
    : {
        submittedAt: 'desc'
      };

  const [total, bids] = await prisma.$transaction([
    prisma.bid.count({
      where
    }),
    prisma.bid.findMany({
      where,
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
      include: bidInclude
    })
  ]);

  return {
    items: bids.map((bid) => serializeBid(bid, auth)),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function listMine(auth, query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const baseWhere = {
    bidderId: auth.userId
  };

  if (query.auctionId) {
    baseWhere.auctionId = query.auctionId;
  }

  if (query.q) {
    baseWhere.OR = [
      { notes: { contains: query.q, mode: 'insensitive' } },
      { auction: { is: { title: { contains: query.q, mode: 'insensitive' } } } },
      {
        auction: {
          is: {
            serviceRequest: { is: { title: { contains: query.q, mode: 'insensitive' } } }
          }
        }
      },
      { asset: { is: { name: { contains: query.q, mode: 'insensitive' } } } }
    ];
  }

  const where = query.status ? { ...baseWhere, status: query.status } : baseWhere;
  const orderByBySort = {
    NEWEST: [{ submittedAt: 'desc' }, { id: 'desc' }],
    OLDEST: [{ submittedAt: 'asc' }, { id: 'asc' }],
    AMOUNT_ASC: [{ amount: 'asc' }, { submittedAt: 'desc' }],
    AMOUNT_DESC: [{ amount: 'desc' }, { submittedAt: 'desc' }]
  };
  const orderBy = orderByBySort[query.sort] || orderByBySort.NEWEST;

  const [total, bids, statusGroups] = await prisma.$transaction([
    prisma.bid.count({ where }),
    prisma.bid.findMany({
      where,
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
      include: bidInclude
    }),
    prisma.bid.groupBy({
      by: ['status'],
      where: baseWhere,
      _count: { _all: true }
    })
  ]);
  const facets = Object.fromEntries(Object.values(BID_STATUSES).map((status) => [status, 0]));

  for (const group of statusGroups) {
    facets[group.status] = group._count._all;
  }

  return {
    items: bids.map((bid) => serializeBid(bid, auth)),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    },
    facets: {
      all: Object.values(facets).reduce((sum, count) => sum + count, 0),
      ...facets
    }
  };
}

async function getById(id, auth) {
  const bid = await prisma.bid.findUnique({
    where: {
      id
    },
    include: bidInclude
  });

  if (!bid) {
    throw new HttpError(404, 'Bid not found');
  }

  assertCanViewBid(auth, bid);

  return serializeBid(bid, auth);
}

async function withdraw(id, auth) {
  const existingBid = await prisma.bid.findUnique({
    where: {
      id
    },
    include: bidInclude
  });

  if (!existingBid) {
    throw new HttpError(404, 'Bid not found');
  }

  assertCanWithdrawBid(auth, existingBid);

  if (existingBid.status !== BID_STATUSES.ACTIVE) {
    throw new HttpError(409, 'Only active bids can be withdrawn');
  }

  assertAuctionAcceptsBids(existingBid.auction);

  const bid = await withAuctionLock(prisma, existingBid.auctionId, async (tx) => {
    const current = await tx.bid.findUnique({ where: { id }, include: bidInclude });
    if (!current || current.status !== BID_STATUSES.ACTIVE) {
      throw new HttpError(409, 'Only active bids can be withdrawn');
    }
    assertAuctionAcceptsBids(current.auction);
    const updatedBid = await tx.bid.update({
      where: {
        id
      },
      data: {
        status: BID_STATUSES.WITHDRAWN,
        withdrawnAt: new Date()
      },
      include: bidInclude
    });

    await notificationService.createManyForUsers(tx, [
      {
        userId: updatedBid.auction.creatorId,
        type: NOTIFICATION_TYPES.BID_WITHDRAWN,
        title: 'Bid ditarik',
        message: `Bid ${updatedBid.currency} ${toNumber(updatedBid.amount)} ditarik dari auction ${updatedBid.auction.title}.`,
        referenceType: 'AUCTION',
        referenceId: updatedBid.auctionId
      },
      {
        userId: updatedBid.bidderId,
        type: NOTIFICATION_TYPES.BID_WITHDRAWN,
        title: 'Bid ditarik',
        message: `Bid ${updatedBid.currency} ${toNumber(updatedBid.amount)} berhasil ditarik.`,
        referenceType: 'AUCTION',
        referenceId: updatedBid.auctionId
      }
    ]);

    return updatedBid;
  });

  return serializeBid(bid, auth);
}

module.exports = {
  assertNoScheduleConflict,
  create,
  getById,
  list,
  listMine,
  withdraw
};
