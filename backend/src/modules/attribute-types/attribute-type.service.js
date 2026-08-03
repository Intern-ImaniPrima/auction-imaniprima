const prisma = require('../../config/prisma');
const { serializeAttributeType } = require('./attribute-type.serializer');

async function list(query) {
  const where = {};

  if (query.isActive !== undefined) {
    where.isActive = query.isActive;
  }

  const attributeTypes = await prisma.attributeType.findMany({
    where,
    orderBy: [
      {
        valueType: 'asc'
      },
      {
        code: 'asc'
      }
    ]
  });

  return attributeTypes.map(serializeAttributeType);
}

module.exports = {
  list
};
