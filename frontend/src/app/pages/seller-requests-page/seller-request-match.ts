import {
  Asset,
  Availability,
  ListingAttributeValue,
  RequestedAttributeValue,
  ServiceRequest,
} from '../../core/models';
import { operatingRangeAllowed } from '../../core/operating-hours';

export interface SellerAssetMatch {
  asset: Asset;
  categoryMatches: boolean;
  specificationsMatch: boolean;
  scheduleMatches: boolean;
  eligible: boolean;
  issues: string[];
}

function comparableText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim().toLowerCase();
}

function attributeMatches(
  listingValue: ListingAttributeValue,
  requestedValue: RequestedAttributeValue,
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

  const available = comparableText(listingValue.normalizedText ?? listingValue.value);
  const required = comparableText(requestedValue.normalizedText ?? requestedValue.value);
  return Boolean(
    available && required && (available.includes(required) || required.includes(available)),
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
  const categoryMatches = request.categoryId
    ? asset.categoryId === request.categoryId
    : asset.assetType === request.requestType;

  if (!categoryMatches) {
    issues.push('Kategori listing berbeda dari kebutuhan buyer.');
  }

  const listingValues = new Map(
    (asset.attributeValues || []).map((value) => [value.categoryAttributeId, value]),
  );
  const unmatchedAttributes = (request.requestedAttributeValues || []).filter((requestedValue) => {
    const listingValue = listingValues.get(requestedValue.categoryAttributeId);
    return !listingValue || !attributeMatches(listingValue, requestedValue);
  });
  const specificationsMatch = unmatchedAttributes.length === 0;

  if (!specificationsMatch) {
    const labels = unmatchedAttributes.map(
      (value) => value.categoryAttribute?.label || 'atribut wajib',
    );
    issues.push(`Spesifikasi belum cocok: ${labels.join(', ')}.`);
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
    eligible: categoryMatches && asset.status === 'ACTIVE',
    issues,
  };
}
