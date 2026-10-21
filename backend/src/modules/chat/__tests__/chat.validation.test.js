const { randomUUID } = require('node:crypto');
const schema = require('../chat.validation');
const service = require('../chat.service');
describe('Private chat boundary', () => {
  const payload = { clientMessageId: randomUUID(), body: 'Hello' };
  it.each(['', ' '.repeat(10), 'x'.repeat(2001), '\u0000'])('rejects invalid message text (%#)', (body) => {
    expect(schema.messageBody.safeParse({ ...payload, body }).success).toBe(false);
  });
  it('accepts multiline Indonesian text, without interpreting markup', () => {
    expect(schema.messageBody.parse({ ...payload, body: 'Halo\n<script>alert(1)</script>' }).body).toContain(
      '<script>'
    );
  });
  it('rejects sender spoofing and unknown fields', () => {
    expect(schema.messageBody.safeParse({ ...payload, senderId: randomUUID() }).success).toBe(false);
  });
  it.each([null, { buyerId: 'other', sellerId: 'another' }])(
    'does not expose nonparticipant conversations',
    (row) => {
      expect(() => service.assertParticipant(row, { userId: 'me' })).toThrow('Percakapan tidak ditemukan');
    }
  );
  it('allows the two actual participants', () => {
    expect(() =>
      service.assertParticipant({ buyerId: 'me', sellerId: 'seller' }, { userId: 'me' })
    ).not.toThrow();
  });
  it('does not permit a future arbitrary read cursor or invalid message cursor', () => {
    expect(schema.readBody.safeParse({ through: -1 }).success).toBe(false);
    expect(schema.messagesQuery.safeParse({ before: 'NaN' }).success).toBe(false);
    expect(schema.messagesQuery.safeParse({ before: Number.MAX_SAFE_INTEGER }).success).toBe(false);
    expect(schema.readBody.safeParse({ through: Number.MAX_SAFE_INTEGER }).success).toBe(false);
  });
});
