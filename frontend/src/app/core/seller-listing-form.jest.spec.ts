import { describe, expect, it } from '@jest/globals';
import { CategoryAttribute } from './models';
import {
  areRequiredAttributesValid,
  attributeOptions,
  buildListingAttributePayload,
  isRequiredAttributeMissing,
  normalizeAttributeValue,
  parseAttributeInputValue,
} from './seller-listing-form';

const textAttr = (overrides: Partial<CategoryAttribute> = {}): CategoryAttribute => ({
  id: 'attr-1',
  label: 'Kapasitas',
  isRequired: true,
  isFilterable: true,
  sortOrder: 1,
  attributeType: { id: 't1', code: 'TEXT', name: 'Text', valueType: 'TEXT' },
  ...overrides,
});

describe('seller-listing-form helpers', () => {
  it('parses NUMBER, BOOLEAN, and text input values', () => {
    const numAttr = textAttr({
      attributeType: { id: 't2', code: 'NUMBER', name: 'Number', valueType: 'NUMBER' },
    });
    expect(parseAttributeInputValue(numAttr, { value: '' } as HTMLInputElement)).toBeUndefined();
    expect(parseAttributeInputValue(numAttr, { value: '42' } as HTMLInputElement)).toBe(42);

    const boolAttr = textAttr({
      attributeType: { id: 't3', code: 'BOOLEAN', name: 'Boolean', valueType: 'BOOLEAN' },
    });
    expect(parseAttributeInputValue(boolAttr, { checked: true } as HTMLInputElement)).toBe(true);
    expect(parseAttributeInputValue(textAttr(), { value: 'AC' } as HTMLInputElement)).toBe('AC');
  });

  it('extracts string options and validates required attributes', () => {
    expect(attributeOptions(textAttr({ options: { values: ['A', 2] } }))).toEqual(['A', '2']);
    expect(attributeOptions(textAttr())).toEqual([]);
    expect(isRequiredAttributeMissing(textAttr(), '')).toBe(true);
    expect(isRequiredAttributeMissing(textAttr({ isRequired: false }), '')).toBe(false);
    expect(areRequiredAttributesValid([textAttr()], () => 'ok')).toBe(true);
    expect(areRequiredAttributesValid([textAttr()], () => '')).toBe(false);
  });

  it('normalizes JSON attribute values and builds payload', () => {
    const jsonAttr = textAttr({
      id: 'attr-json',
      attributeType: { id: 't4', code: 'JSON', name: 'JSON', valueType: 'JSON' },
    });
    expect(normalizeAttributeValue(jsonAttr, '{"seats":4}')).toEqual({ seats: 4 });
    expect(
      buildListingAttributePayload(
        [jsonAttr, textAttr({ id: 'empty', isRequired: false })],
        (id) => (id === 'attr-json' ? '{"seats":4}' : undefined),
      ),
    ).toEqual([{ categoryAttributeId: 'attr-json', value: { seats: 4 } }]);
  });
});
