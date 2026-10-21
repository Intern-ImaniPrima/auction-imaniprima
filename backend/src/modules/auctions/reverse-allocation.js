const { Prisma } = require('@prisma/client');
const { z } = require('zod');
const HttpError = require('../../utils/http-error');
const { quantitySchema, quantityOf } = require('../../utils/rental-quantity');
const { normalizePeriods, offerPeriods } = require('../../utils/quantity-periods');
const { isMoney } = require('../../utils/money');
const { MULTI, PER_UNIT, FIXED_PACKAGE } = require('../bids/reverse-quote');

const allocationPreviewSchema = z
  .object({
    allocations: z
      .array(z.object({ bidId: z.string().uuid(), quantity: quantitySchema.optional() }).strict())
      .min(1)
      .max(20)
  })
  .strict()
  .superRefine((value, ctx) => {
    if (new Set(value.allocations.map((entry) => entry.bidId)).size !== value.allocations.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['allocations'],
        message: 'Penawaran yang sama tidak boleh dialokasikan dua kali.'
      });
    }
  });

function allocationPlan(auction, selections, bids) {
  if (auction.auctionType !== 'REVERSE' || auction.serviceRequest?.fulfillmentMode !== MULTI) {
    throw new HttpError(409, 'Pratinjau alokasi hanya tersedia untuk kebutuhan beberapa Seller.');
  }
  const parsed = allocationPreviewSchema.safeParse({ allocations: selections });
  if (!parsed.success) throw new HttpError(400, 'Pilih 1-20 penawaran unik dengan jumlah unit yang valid.');
  const request = auction.serviceRequest;
  const byId = new Map(bids.map((bid) => [bid.id, bid]));
  let schedule;
  let total = new Prisma.Decimal(0);
  const entries = selections.map((selection) => {
    const bid = byId.get(selection.bidId);
    if (!bid || bid.auctionId !== auction.id)
      throw new HttpError(404, 'Penawaran tidak ditemukan untuk lelang ini.');
    if (bid.status !== 'ACTIVE')
      throw new HttpError(409, 'Penawaran tidak lagi aktif. Muat ulang sebelum menyusun alokasi.');
    const quantity = quantityOf(selection.quantity ?? bid.quantity);
    const startAt = bid.offeredStartAt || request.startAt;
    const endAt = bid.offeredEndAt || request.endAt;
    if (startAt <= new Date() || endAt <= startAt)
      throw new HttpError(409, 'Jadwal penawaran telah lewat atau tidak valid.');
    if (schedule && (+schedule.startAt !== +startAt || +schedule.endAt !== +endAt)) {
      throw new HttpError(409, 'Semua penawaran terpilih harus mempunyai jadwal layanan yang sama.');
    }
    schedule = { startAt, endAt };
    if (quantity > quantityOf(bid.quantity))
      throw new HttpError(409, 'Jumlah alokasi melebihi jumlah yang ditawarkan Seller.');
    const priceBasis = bid.priceBasis || FIXED_PACKAGE;
    if (priceBasis !== PER_UNIT && priceBasis !== FIXED_PACKAGE)
      throw new HttpError(409, 'Dasar harga penawaran tidak valid.');
    if (priceBasis === FIXED_PACKAGE && quantity !== bid.quantity) {
      throw new HttpError(409, 'Paket tetap harus diambil utuh dan tidak dapat dibagi atau diprorata.');
    }
    const quantityPeriods = normalizePeriods(bid.quantityPeriods, startAt, endAt, bid.quantity);
    if (Boolean(quantityPeriods) !== Boolean(request.quantityPeriods)) {
      throw new HttpError(409, 'Rincian periode penawaran tidak lagi sesuai kebutuhan.');
    }
    if (quantityPeriods) {
      const required = offerPeriods(request, schedule);
      const boundaries = new Set(
        required.flatMap((period) => [+new Date(period.startAt), +new Date(period.endAt)])
      );
      if (
        quantityPeriods.some(
          (period) =>
            !boundaries.has(+new Date(period.startAt)) ||
            !boundaries.has(+new Date(period.endAt)) ||
            required.some(
              (needed) =>
                +new Date(needed.startAt) < +new Date(period.endAt) &&
                +new Date(needed.endAt) > +new Date(period.startAt) &&
                period.quantity > needed.quantity
            )
        )
      ) {
        throw new HttpError(409, 'Rincian penawaran telah berubah atau melebihi kebutuhan tiap periode.');
      }
    }
    if (
      priceBasis === PER_UNIT &&
      (quantityPeriods ||
        !isMoney(bid.unitOfferAmount) ||
        !new Prisma.Decimal(bid.unitOfferAmount).mul(bid.quantity).eq(bid.amount))
    ) {
      throw new HttpError(
        409,
        'Harga per unit penawaran tidak lagi konsisten. Minta Seller mengirim penawaran baru.'
      );
    }
    const amount =
      priceBasis === PER_UNIT
        ? new Prisma.Decimal(bid.unitOfferAmount).mul(quantity)
        : new Prisma.Decimal(bid.amount);
    if (!isMoney(amount))
      throw new HttpError(409, 'Nominal alokasi tidak valid atau melebihi batas transaksi.');
    total = total.add(amount);
    return { bid, quantity, quantityPeriods, amount, priceBasis, ...schedule };
  });
  if (!isMoney(total)) throw new HttpError(409, 'Total alokasi melebihi batas nominal transaksi.');
  const required = request.quantityPeriods
    ? offerPeriods(request, schedule)
    : [
        {
          ...schedule,
          quantity: quantityOf(request.quantity),
          maxQuantity: quantityOf(request.maxQuantity ?? request.quantity)
        }
      ];
  const events = entries.flatMap(
    (entry) =>
      entry.quantityPeriods || [
        {
          startAt: entry.startAt,
          endAt: entry.endAt,
          quantity: entry.quantity
        }
      ]
  );
  const boundaries = [
    ...new Set(
      [...required, ...events].flatMap((period) => [+new Date(period.startAt), +new Date(period.endAt)])
    )
  ].sort((a, b) => a - b);
  const issues = [];
  const coverage = boundaries.slice(0, -1).map((begins, index) => {
    const ends = boundaries[index + 1];
    const need = required.find(
      (period) => +new Date(period.startAt) <= begins && +new Date(period.endAt) >= ends
    );
    if (!need) throw new HttpError(409, 'Periode penawaran berada di luar jadwal kebutuhan.');
    const allocatedQuantity = events
      .filter((period) => +new Date(period.startAt) < ends && +new Date(period.endAt) > begins)
      .reduce((sum, period) => sum + period.quantity, 0);
    const minimumQuantity = need.quantity;
    const maximumQuantity = need.maxQuantity ?? minimumQuantity;
    const row = {
      startAt: new Date(begins),
      endAt: new Date(ends),
      minimumQuantity,
      maximumQuantity,
      allocatedQuantity
    };
    if (allocatedQuantity < minimumQuantity)
      issues.push({
        code: 'QUANTITY_SHORTAGE',
        ...row,
        missingQuantity: minimumQuantity - allocatedQuantity
      });
    if (allocatedQuantity > maximumQuantity)
      issues.push({ code: 'QUANTITY_EXCESS', ...row, excessQuantity: allocatedQuantity - maximumQuantity });
    return row;
  });
  const budget = request.maxBudget ?? auction.startingPrice;
  const withinBudget = total.lte(budget);
  if (!withinBudget)
    issues.push({
      code: 'BUDGET_EXCEEDED',
      budgetAmount: Number(budget),
      excessAmount: total.sub(budget).toNumber()
    });
  return {
    entries,
    totalAmount: total,
    coverage,
    issues,
    withinBudget,
    complete: issues.every((issue) => !issue.code.startsWith('QUANTITY_')),
    ...schedule
  };
}

module.exports = { allocationPreviewSchema, allocationPlan };
