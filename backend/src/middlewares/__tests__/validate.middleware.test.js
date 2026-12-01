const { z } = require('zod');
const { validateBody, validateQuery } = require('../validate.middleware');

describe('Localized boundary validation', () => {
  it('keeps field paths and numeric limits while explaining invalid input in Indonesian', () => {
    const next = jest.fn();
    validateBody(z.object({ email: z.email(), quantity: z.number().int().min(1) }))(
      { body: { email: 'invalid', quantity: 0 } },
      {},
      next
    );
    const error = next.mock.calls[0][0];
    expect(error.statusCode).toBe(400);
    expect(error.message).toBe('Periksa kembali isian Anda.');
    expect(error.errors).toEqual([
      { path: 'email', message: 'Masukkan alamat email yang valid.' },
      { path: 'quantity', message: 'Nilai minimal 1.' }
    ]);
  });

  it('retains specific business reasons in custom validation', () => {
    const next = jest.fn();
    const reason = 'Waktu selesai harus setelah waktu mulai.';
    validateQuery(z.object({ end: z.number() }).refine(() => false, { path: ['end'], message: reason }))(
      { query: { end: 2 } },
      {},
      next
    );
    expect(next.mock.calls[0][0].errors).toEqual([{ path: 'end', message: reason }]);
  });

  it('passes parsed values without an error when input is valid', () => {
    const next = jest.fn();
    const req = { query: { quantity: '3' } };
    validateQuery(z.object({ quantity: z.coerce.number().int().positive() }))(req, {}, next);
    expect(req.query).toEqual({ quantity: 3 });
    expect(next).toHaveBeenCalledWith();
  });
});
