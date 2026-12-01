const { z } = require('zod');

function parseBoolean(value) {
  return value === 'true' ? true : value === 'false' ? false : value;
}

function parseFilters(value) {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function attributeFiltersSchema(message) {
  const filter = z
    .object({
      categoryAttributeId: z.string().uuid(),
      value: z.unknown().optional(),
      text: z.string().trim().min(1).max(500).optional(),
      number: z.coerce.number().optional(),
      min: z.coerce.number().optional(),
      max: z.coerce.number().optional(),
      boolean: z.preprocess(parseBoolean, z.boolean().optional())
    })
    .refine(
      (item) => ['value', 'text', 'number', 'min', 'max', 'boolean'].some((key) => item[key] !== undefined),
      { message }
    );
  return z.preprocess(parseFilters, z.array(filter).max(20).optional());
}

module.exports = { attributeFiltersSchema };
