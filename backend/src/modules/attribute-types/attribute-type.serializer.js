function serializeAttributeType(attributeType) {
  return {
    id: attributeType.id,
    code: attributeType.code,
    name: attributeType.name,
    valueType: attributeType.valueType,
    description: attributeType.description,
    configSchema: attributeType.configSchema || null,
    isActive: attributeType.isActive,
    createdAt: attributeType.createdAt,
    updatedAt: attributeType.updatedAt
  };
}

module.exports = {
  serializeAttributeType
};
