const { z } = require('zod');

const idParams = z.object({ id: z.uuid() });
const startBody = z.object({ memberId: z.uuid() }).strict();
const listQuery = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  q: z.string().trim().max(120).optional()
});
const messagesQuery = z.object({ before: z.coerce.number().int().positive().max(2147483647).optional() });
const messageBody = z
  .object({
    clientMessageId: z.uuid(),
    body: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .refine(
        (value) =>
          [...value].every((character) => {
            const code = character.charCodeAt(0);
            return (code >= 32 && code !== 127) || [9, 10, 13].includes(code);
          }),
        'Karakter pesan tidak valid.'
      ),
    listingId: z.uuid().optional()
  })
  .strict();
const readBody = z.object({ through: z.number().int().positive().max(2147483647) }).strict();
const blockBody = z.object({ blocked: z.boolean() }).strict();
module.exports = { blockBody, idParams, listQuery, messageBody, messagesQuery, readBody, startBody };
