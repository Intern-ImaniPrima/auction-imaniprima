import { Category, CategoryAttribute } from './models';

export function isCategoryAttributeActive(attribute: CategoryAttribute): boolean {
  return attribute.isActive !== false;
}

export function activeCategoryAttributes(
  category: Category | null | undefined,
): CategoryAttribute[] {
  return (category?.attributes || []).filter(isCategoryAttributeActive);
}
