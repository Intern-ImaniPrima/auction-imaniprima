import { describe, expect, it } from '@jest/globals';
import { Category } from './models';
import {
  activeCategoryAttributes,
  isCategoryAttributeActive,
  attributeOptionLabel,
  locationAttributeFallback,
  isPrimaryLocationAttribute,
} from './category-attributes';

const category: Category = {
  id: 'category-1',
  name: 'Sewa Peralatan',
  slug: 'equipment-rental',
  status: 'ACTIVE',
  attributes: [
    {
      id: 'attribute-active',
      label: 'Beban Maksimum',
      isRequired: true,
      isFilterable: true,
      isActive: true,
      sortOrder: 0,
    },
    {
      id: 'attribute-legacy',
      label: 'Kode Lama',
      isRequired: true,
      isFilterable: false,
      isActive: false,
      sortOrder: 1,
    },
  ],
};

describe('category attribute helpers', () => {
  it('uses configured labels and humanizes stable option codes without changing stored values', () => {
    expect(attributeOptionLabel('MEETING_ROOM')).toBe('Meeting room');
    expect(attributeOptionLabel('MEETING_ROOM', { labels: { MEETING_ROOM: 'Ruang rapat' } })).toBe(
      'Ruang rapat',
    );
    expect(attributeOptionLabel('BYD')).toBe('BYD');
    expect(attributeOptionLabel('CCTV')).toBe('CCTV');
    expect(attributeOptionLabel('TRUCKING')).toBe('Trucking');
    expect(attributeOptionLabel('GOOD', { labels: { GOOD: 'Layak operasi' } })).toBe(
      'Layak operasi',
    );
  });
  it('reuses the address area only for a single unambiguous location slot', () => {
    const location = {
      ...category.attributes![0],
      id: 'location',
      attributeType: {
        id: 'type',
        code: 'LOCATION',
        name: 'Lokasi',
        valueType: 'LOCATION' as const,
      },
    };
    expect(
      locationAttributeFallback({ ...category, attributes: [location] }, 'location', 'Jakarta'),
    ).toBe('Jakarta');
    expect(
      locationAttributeFallback(
        { ...category, attributes: [location, { ...location, id: 'other' }] },
        'location',
        'Jakarta',
      ),
    ).toBeUndefined();
  });
  it('treats an omitted lifecycle status as active for backward compatibility', () => {
    expect(
      isCategoryAttributeActive({
        id: 'attribute-old-contract',
        label: 'Lokasi',
        isRequired: false,
        isFilterable: true,
        sortOrder: 0,
      }),
    ).toBe(true);
  });

  it('distinguishes an explicitly bound area from manual service coverage with multiple location slots', () => {
    const location = {
      ...category.attributes![0],
      attributeType: {
        id: 'type',
        code: 'LOCATION',
        name: 'Lokasi',
        valueType: 'LOCATION' as const,
      },
    };
    const multiple = {
      ...category,
      attributes: [
        { ...location, id: 'location', options: { addressSource: 'PRIMARY_AREA' } },
        { ...location, id: 'coverage', options: { addressSource: 'MANUAL' } },
      ],
    };
    expect(locationAttributeFallback(multiple, 'location', 'Bandung')).toBe('Bandung');
    expect(locationAttributeFallback(multiple, 'coverage', 'Bandung')).toBeUndefined();
    expect(locationAttributeFallback(multiple, 'location', '')).toBeUndefined();
    expect(isPrimaryLocationAttribute(multiple, multiple.attributes[0])).toBe(true);
    expect(isPrimaryLocationAttribute(multiple, multiple.attributes[1])).toBe(false);
  });

  it('returns only attributes that can be used for new input', () => {
    expect(activeCategoryAttributes(category).map((attribute) => attribute.id)).toEqual([
      'attribute-active',
    ]);
  });
});
