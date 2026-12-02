import { CategoryAttribute } from './models';

export function parseAttributeInputValue(
  attribute: CategoryAttribute,
  target: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
): unknown {
  const valueType = attribute.attributeType?.valueType;
  if (valueType === 'NUMBER') {
    return target.value === '' ? undefined : Number(target.value);
  }
  if (valueType === 'BOOLEAN') {
    return (target as HTMLInputElement).checked;
  }
  return target.value;
}

export function attributeOptions(attribute: CategoryAttribute): string[] {
  const values = attribute.options?.['values'];
  return Array.isArray(values) ? values.map(String) : [];
}

export function isRequiredAttributeMissing(attribute: CategoryAttribute, value: unknown): boolean {
  if (!attribute.isRequired) {
    return false;
  }
  return value === undefined || value === null || value === '';
}

export function normalizeAttributeValue(attribute: CategoryAttribute, value: unknown): unknown {
  if (attribute.attributeType?.valueType === 'JSON' && typeof value === 'string') {
    return JSON.parse(value);
  }
  return value;
}

export function areRequiredAttributesValid(
  attributes: CategoryAttribute[],
  resolveValue: (attributeId: string) => unknown,
): boolean {
  return attributes.every((attribute) => {
    if (!attribute.isRequired) return true;
    const value = resolveValue(attribute.id);
    return value !== undefined && value !== null && value !== '';
  });
}

export function buildListingAttributePayload(
  attributes: CategoryAttribute[],
  resolveValue: (attributeId: string) => unknown,
): Array<{ categoryAttributeId: string; value: unknown }> {
  return attributes
    .filter((attribute) => resolveValue(attribute.id) !== undefined)
    .map((attribute) => ({
      categoryAttributeId: attribute.id,
      value: normalizeAttributeValue(attribute, resolveValue(attribute.id)),
    }));
}
