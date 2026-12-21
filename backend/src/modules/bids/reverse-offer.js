const { Prisma } = require('@prisma/client');
const { isDeepStrictEqual } = require('node:util');
const HttpError = require('../../utils/http-error');
const { trackingMode } = require('../tracking/tracking-policy');
const { isNoPreference } = require('../../utils/request-preference');

function text(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase();
}

function compareOfferAttributes(asset, request) {
  const values = new Map((asset.attributeValues || []).map((item) => [item.categoryAttributeId, item]));
  return (request.requestedAttributeValues || []).map((required) => {
    const offered = values.get(required.categoryAttributeId);
    const type = required.categoryAttribute?.attributeType?.valueType;
    let matches = isNoPreference(required.value);
    if (offered && !matches) {
      if (type === 'NUMBER') {
        const left = Number(offered.normalizedNumber ?? offered.value);
        const right = Number(required.normalizedNumber ?? required.value);
        matches = Number.isFinite(left) && Number.isFinite(right) && left >= right;
      } else if (type === 'BOOLEAN') {
        matches = offered.normalizedBoolean === required.normalizedBoolean;
      } else if (type === 'JSON') {
        matches = isDeepStrictEqual(offered.value, required.value);
      } else {
        const left = text(offered.normalizedText ?? offered.value);
        const right = text(required.normalizedText ?? required.value);
        matches = Boolean(
          left &&
          right &&
          (type === 'SINGLE_SELECT' || request.requireMatchingSpecs
            ? left === right
            : left.includes(right) || right.includes(left))
        );
      }
    }
    return {
      categoryAttributeId: required.categoryAttributeId,
      label: required.categoryAttribute?.label || 'Spesifikasi',
      ...(required.categoryAttribute?.options
        ? { options: JSON.parse(JSON.stringify(required.categoryAttribute.options)) }
        : {}),
      requested: required.value,
      offered: offered?.value ?? null,
      needsReview: !matches
    };
  });
}

function resolveOfferSchedule(payload, auction) {
  if (auction.auctionType !== 'REVERSE') {
    if (payload.offeredStartAt || payload.offeredEndAt) {
      throw new HttpError(400, 'Alternative schedule is only allowed for reverse auction');
    }
    return null;
  }
  const request = auction.serviceRequest;
  const startAt = payload.offeredStartAt || request?.startAt;
  const endAt = payload.offeredEndAt || request?.endAt;
  if (!startAt || !endAt) return null;
  if (!Number.isFinite(+startAt) || !Number.isFinite(+endAt) || startAt >= endAt) {
    throw new HttpError(400, 'Proposed end must be after start');
  }
  if (startAt <= new Date() || startAt < auction.endAt) {
    throw new HttpError(
      400,
      'Proposed service must start at or after the bidding deadline and in the future'
    );
  }
  return { startAt, endAt };
}

function buildOfferSnapshot(asset, request, quantity = 1) {
  if (!asset || !request) return null;
  const attributes = compareOfferAttributes(asset, request);
  const depositPerUnit = Number(asset.metadata?.rentalPricing?.depositAmount ?? 0);
  return {
    version: 1,
    listingName: asset.name,
    trackingMode: trackingMode(asset),
    baseLocation: asset.baseLocation,
    quantity,
    requestedQuantity: request.quantity ?? 1,
    requestedMaxQuantity: request.maxQuantity ?? request.quantity ?? 1,
    // The listing deposit is frozen with the offer so the Buyer compares what will be charged.
    ...(depositPerUnit > 0 ? { depositPerUnit } : {}),
    attributes
  };
}

// Deposit for the units actually awarded; offers made before deposits existed carry none.
function offerDeposit(bid, quantity) {
  return new Prisma.Decimal(bid.offerSnapshot?.depositPerUnit ?? 0).mul(quantity);
}

module.exports = { buildOfferSnapshot, compareOfferAttributes, offerDeposit, resolveOfferSchedule };
