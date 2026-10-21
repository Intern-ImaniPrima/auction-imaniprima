import { Category, CategoryAttribute } from './models';

export function isCategoryAttributeActive(attribute: CategoryAttribute): boolean {
  return attribute.isActive !== false;
}

export function activeCategoryAttributes(
  category: Category | null | undefined,
): CategoryAttribute[] {
  return (category?.attributes || []).filter(isCategoryAttributeActive);
}

export function locationAttributeFallback(
  category: Category | null | undefined,
  attributeId: string,
  area: string,
): string | undefined {
  const locations = activeCategoryAttributes(category).filter(
    (attribute) => attribute.attributeType?.valueType === 'LOCATION',
  );
  const attribute = locations.find((item) => item.id === attributeId);
  const source = attribute?.options?.['addressSource'];
  if (source === 'MANUAL') return undefined;
  if (source === 'PRIMARY_AREA') return area || undefined;
  // Multiple location slots may have distinct meanings; do not guess their mapping.
  return area && locations.length === 1 && locations[0].id === attributeId ? area : undefined;
}

export function isPrimaryLocationAttribute(
  category: Category | null | undefined,
  attribute: CategoryAttribute,
): boolean {
  return locationAttributeFallback(category, attribute.id, 'primary-area') !== undefined;
}

export function attributeOptionLabel(value: string, options?: unknown): string {
  const labels =
    options && typeof options === 'object' ? (options as Record<string, unknown>)['labels'] : null;
  if (labels && typeof labels === 'object') {
    const label = (labels as Record<string, unknown>)[value];
    if (typeof label === 'string' && label.trim()) return label;
  }
  const commonLabels: Record<string, string> = {
    STANDARD: 'Standar',
    SECURE: 'Aman',
    PRIORITY: 'Prioritas',
    NEW: 'Baru',
    GOOD: 'Baik',
    FAIR: 'Cukup',
  };
  if (typeof commonLabels[value] === 'string') return commonLabels[value];
  // Single all-caps words of five or more letters are option codes, not acronyms (GPS, CCTV, BYD).
  if (/^[A-Z][A-Z0-9_]+$/.test(value) && (value.includes('_') || /^[A-Z]{5,}$/.test(value))) {
    return value
      .toLowerCase()
      .replaceAll('_', ' ')
      .replace(/^./, (letter) => letter.toUpperCase());
  }
  return value;
}
