const { addressLabel } = require('../regions/region.service');

function bindRequestLocation(category, values, validatedAddress) {
  if (!validatedAddress) return values;
  const locations = category.attributes.filter(
    (attribute) => attribute.attributeType?.valueType === 'LOCATION'
  );
  const bound = locations.filter(
    (attribute) =>
      attribute.options?.addressSource === 'PRIMARY_AREA' ||
      (!attribute.options?.addressSource && locations.length === 1)
  );
  const boundIds = new Set(bound.map((attribute) => attribute.id));
  return [
    ...values.filter((value) => !boundIds.has(value.categoryAttributeId)),
    ...bound.map((attribute) => ({
      categoryAttributeId: attribute.id,
      value: addressLabel(validatedAddress)
    }))
  ];
}
module.exports = { bindRequestLocation };
