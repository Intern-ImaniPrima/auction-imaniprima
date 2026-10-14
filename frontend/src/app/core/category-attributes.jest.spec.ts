import { describe, expect, it } from '@jest/globals';
import { Category } from './models';
import { activeCategoryAttributes, isCategoryAttributeActive } from './category-attributes';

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

  it('returns only attributes that can be used for new input', () => {
    expect(activeCategoryAttributes(category).map((attribute) => attribute.id)).toEqual([
      'attribute-active',
    ]);
  });
});
