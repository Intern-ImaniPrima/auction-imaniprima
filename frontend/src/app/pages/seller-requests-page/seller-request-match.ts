import {
  Asset,
  Availability,
  ListingAttributeValue,
  RequestedAttributeValue,
  ServiceRequest,
} from '../../core/models';
import { operatingRangeAllowed } from '../../core/operating-hours';
import { isNoPreference } from '../../core/request-preference';

export interface SellerAssetMatch {
  asset: Asset;
  categoryMatches: boolean;
  specificationsMatch: boolean;
  scheduleMatches: boolean;
  /** The listing pool holds at least the minimum units the buyer asked for. */
  quantityMatches: boolean;
  eligible: boolean;
  issues: string[];
  unmatchedLabels: string[];
}

function comparableText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim().toLowerCase();
}

function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, index) => sameJson(item, right[index]))
    );
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  const entries = Object.entries(left);
  const value = right as Record<string, unknown>;
  return (
    entries.length === Object.keys(value).length &&
    entries.every(([key, item]) => Object.hasOwn(value, key) && sameJson(item, value[key]))
  );
}

function attributeMatches(
  listingValue: ListingAttributeValue,
  requestedValue: RequestedAttributeValue,
  strict: boolean,
): boolean {
  const valueType = requestedValue.categoryAttribute?.attributeType?.valueType;

  if (valueType === 'NUMBER') {
    const available = Number(listingValue.normalizedNumber ?? listingValue.value);
    const required = Number(requestedValue.normalizedNumber ?? requestedValue.value);
    return Number.isFinite(available) && Number.isFinite(required) && available >= required;
  }

  if (valueType === 'BOOLEAN') {
    return listingValue.normalizedBoolean === requestedValue.normalizedBoolean;
  }
  if (valueType === 'JSON') return sameJson(listingValue.value, requestedValue.value);

  const available = comparableText(listingValue.normalizedText ?? listingValue.value);
  const required = comparableText(requestedValue.normalizedText ?? requestedValue.value);
  return Boolean(
    available &&
    required &&
    (valueType === 'SINGLE_SELECT' || strict
      ? available === required
      : available.includes(required) || required.includes(available)),
  );
}

function coversRequestedSchedule(availability: Availability, request: ServiceRequest): boolean {
  const slotStart = new Date(availability.startAt).getTime();
  const slotEnd = new Date(availability.endAt).getTime();
  const requestStart = new Date(request.startAt).getTime();
  const requestEnd = new Date(request.endAt).getTime();

  return (
    availability.status === 'AVAILABLE' &&
    [slotStart, slotEnd, requestStart, requestEnd].every(Number.isFinite) &&
    slotStart <= requestStart &&
    slotEnd >= requestEnd &&
    operatingRangeAllowed(availability, new Date(request.startAt), new Date(request.endAt))
  );
}

export function evaluateSellerAssetMatch(
  asset: Asset,
  request: ServiceRequest,
  availabilities: Availability[],
): SellerAssetMatch {
  const issues: string[] = [];
  // The backend rejects bids on uncategorized (legacy) requests, so no listing can match them.
  const categoryMatches = Boolean(request.categoryId) && asset.categoryId === request.categoryId;

  if (!request.categoryId) {
    issues.push('Kebutuhan buyer belum memiliki kategori.');
  } else if (!categoryMatches) {
    issues.push('Kategori produk berbeda dari kebutuhan buyer.');
  }

  const listingValues = new Map(
    (asset.attributeValues || []).map((value) => [value.categoryAttributeId, value]),
  );
  const unmatchedAttributes = (request.requestedAttributeValues || []).filter((requestedValue) => {
    if (isNoPreference(requestedValue.value)) return false;
    const listingValue = listingValues.get(requestedValue.categoryAttributeId);
    return (
      !listingValue ||
      !attributeMatches(listingValue, requestedValue, Boolean(request.requireMatchingSpecs))
    );
  });
  const specificationsMatch = unmatchedAttributes.length === 0;

  const unmatchedLabels = unmatchedAttributes.map(
    (value) => value.categoryAttribute?.label || 'atribut wajib',
  );
  if (!specificationsMatch) {
    issues.push(`Spesifikasi belum cocok: ${unmatchedLabels.join(', ')}.`);
  }

  const stock = asset.totalQuantity ?? 1;
  // A multi-Seller need may be covered partly by each Seller, so one unit is enough to take part.
  const required = request.fulfillmentMode === 'MULTI_SELLER' ? 1 : (request.quantity ?? 1);
  const quantityMatches = stock >= required;
  if (!quantityMatches) {
    issues.push(`Stok produk ${stock} unit, buyer membutuhkan minimal ${required} unit.`);
  }

  const scheduleMatches = availabilities.some((availability) =>
    coversRequestedSchedule(availability, request),
  );

  if (!scheduleMatches) {
    issues.push('Jadwal belum tercantum dalam kalender. Pastikan kesiapan waktu penawaran.');
  }

  return {
    asset,
    categoryMatches,
    specificationsMatch,
    scheduleMatches,
    quantityMatches,
    eligible: categoryMatches && quantityMatches && ['ACTIVE', 'INVENTORY'].includes(asset.status),
    issues,
    unmatchedLabels,
  };
}

// Closest listings first: active ones, then by how many requested specifications differ.
export function sortMatchesByFit(matches: SellerAssetMatch[]): SellerAssetMatch[] {
  return [...matches].sort(
    (left, right) =>
      Number(right.eligible) - Number(left.eligible) ||
      left.unmatchedLabels.length - right.unmatchedLabels.length,
  );
}

/**
 * Showcase slides for the Seller: pictured requests first (their own photo, or the Seller's
 * listing photo of the same category). Without any picture there is nothing to showcase.
 */
export function pickShowcaseSlides<T extends { image: string | null }>(
  slides: T[],
  limit = 5,
): T[] {
  return slides.filter((slide) => Boolean(slide.image)).slice(0, limit);
}

/** Side card image: a Seller listing photo that the showcase slides do not already show. */
export function pickSideImage(photos: string[], slides: { image: string | null }[]): string | null {
  const shown = new Set(slides.map((slide) => slide.image));
  return photos.find((photo) => !shown.has(photo)) ?? null;
}
