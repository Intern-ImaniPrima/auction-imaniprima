const { z } = require('zod');

function parseBooleanQuery(value) {
  if (value === undefined || typeof value === 'boolean') {
    return value;
  }

  if (value === 'true') {
    return true;
  }

  if (value === 'false') {
    return false;
  }

  return value;
}

const listAttributeTypeQuerySchema = z.object({
  isActive: z.preprocess(parseBooleanQuery, z.boolean().optional())
});

module.exports = {
  listAttributeTypeQuerySchema
};
