const { Prisma } = require('@prisma/client');
const HttpError = require('../../utils/http-error');
const { isMoney } = require('../../utils/money');
const { quantityOf, assertRequestedQuantity } = require('../../utils/rental-quantity');
const { normalizePeriods, offerPeriods } = require('../../utils/quantity-periods');

const MULTI = 'MULTI_SELLER';
const PER_UNIT = 'PER_UNIT';
const FIXED_PACKAGE = 'FIXED_PACKAGE';

function resolveBidQuote(payload, auction, quantity) {
  const priceBasis = payload.priceBasis ?? FIXED_PACKAGE;
  if (![FIXED_PACKAGE, PER_UNIT].includes(priceBasis))
    throw new HttpError(400, 'Dasar harga penawaran tidak valid.');
  if (priceBasis === PER_UNIT) {
    if (
      auction.auctionType !== 'REVERSE' ||
      auction.serviceRequest?.fulfillmentMode !== MULTI ||
      auction.serviceRequest?.quantityPeriods
    ) {
      throw new HttpError(
        400,
        'Harga per unit hanya tersedia untuk alokasi beberapa Seller dengan jumlah tetap sepanjang jadwal.'
      );
    }
    if (payload.amount !== undefined || !isMoney(payload.unitOfferAmount)) {
      throw new HttpError(
        400,
        'Isi unitOfferAmount sebagai harga satu unit untuk seluruh jadwal, tanpa amount.'
      );
    }
    const amount = new Prisma.Decimal(payload.unitOfferAmount).mul(quantity);
    if (!isMoney(amount))
      throw new HttpError(400, 'Total referensi penawaran melebihi batas nominal transaksi.');
    return { priceBasis, unitOfferAmount: Number(payload.unitOfferAmount), amount: amount.toNumber() };
  }
  if (payload.unitOfferAmount !== undefined || !isMoney(payload.amount)) {
    throw new HttpError(400, 'Paket tetap memerlukan amount total paket, tanpa unitOfferAmount.');
  }
  return { priceBasis, amount: Number(payload.amount) };
}

function resolveReverseQuantity(payload, auction, schedule) {
  const request = auction.serviceRequest;
  if (request?.fulfillmentMode !== MULTI) {
    if (payload.quantityPeriods !== undefined)
      throw new HttpError(400, 'Rincian jumlah Seller hanya tersedia pada kebutuhan beberapa Seller.');
    const quantity = quantityOf(
      payload.quantity ?? (request?.quantityPeriods ? request.quantity : undefined)
    );
    assertRequestedQuantity(request, quantity);
    return { quantity, quantityPeriods: offerPeriods(request, schedule, quantity) };
  }
  if (!request.quantityPeriods) {
    if (payload.quantityPeriods !== undefined)
      throw new HttpError(400, 'Kebutuhan ini memakai jumlah tetap, bukan rincian periode.');
    const quantity = quantityOf(payload.quantity);
    if (quantity > quantityOf(request.maxQuantity ?? request.quantity))
      throw new HttpError(409, 'Jumlah yang ditawarkan melebihi kebutuhan maksimum Buyer.');
    return { quantity, quantityPeriods: null };
  }
  const required = offerPeriods(request, schedule);
  const proposed =
    payload.quantityPeriods ??
    (payload.quantity === undefined
      ? required
      : required.map((period) => ({ ...period, quantity: quantityOf(payload.quantity) })));
  const periods = normalizePeriods(proposed, schedule.startAt, schedule.endAt, payload.quantity);
  const boundaries = new Set(
    required.flatMap((period) => [+new Date(period.startAt), +new Date(period.endAt)])
  );
  for (const period of periods) {
    const start = +new Date(period.startAt);
    const end = +new Date(period.endAt);
    if (
      !boundaries.has(start) ||
      !boundaries.has(end) ||
      required.some(
        (needed) =>
          +new Date(needed.startAt) < end &&
          +new Date(needed.endAt) > start &&
          period.quantity > needed.quantity
      )
    ) {
      throw new HttpError(
        409,
        'Rincian penawaran harus mengikuti batas periode Buyer dan tidak melebihi jumlah yang dibutuhkan.'
      );
    }
  }
  return { quantity: Math.max(...periods.map((period) => period.quantity)), quantityPeriods: periods };
}

function serializeQuote(bid) {
  return bid.priceBasis === PER_UNIT || bid.offerSnapshot?.fulfillmentMode === MULTI
    ? {
        priceBasis: bid.priceBasis || FIXED_PACKAGE,
        unitOfferAmount: bid.unitOfferAmount == null ? null : Number(bid.unitOfferAmount)
      }
    : {};
}
function serializeFulfillmentMode(request) {
  return request?.fulfillmentMode === MULTI ? { fulfillmentMode: MULTI } : {};
}

module.exports = {
  MULTI,
  PER_UNIT,
  FIXED_PACKAGE,
  resolveBidQuote,
  resolveReverseQuantity,
  serializeQuote,
  serializeFulfillmentMode
};
