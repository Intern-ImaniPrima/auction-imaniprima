const { registerSchema, loginSchema, refreshSchema, resetPasswordSchema } = require('../auth.validation');
const user = { name: 'Buyer', email: 'buyer@example.test', password: 'a'.repeat(70) + '1!' };
describe('Authentication input boundaries', () => {
  it('rejects administrator self-registration', () => {
    expect(registerSchema.safeParse({ ...user, role: 'ADMIN' }).success).toBe(false);
  });
  it('accepts at most 72 UTF-8 bytes rather than silently truncating bcrypt passwords', () => {
    expect(registerSchema.safeParse(user).success).toBe(true);
    expect(registerSchema.safeParse({ ...user, password: '\u00e9'.repeat(35) + '1!' }).success).toBe(true);
    for (const password of ['a'.repeat(71) + '1!', '\u00e9'.repeat(36) + '1!']) {
      expect(registerSchema.safeParse({ ...user, password }).success).toBe(false);
      expect(loginSchema.safeParse({ email: user.email, password }).success).toBe(false);
      expect(resetPasswordSchema.safeParse({ token: 'b'.repeat(64), password }).success).toBe(false);
    }
  });
  it('bounds token payload size', () => {
    expect(refreshSchema.safeParse({ refreshToken: 'a'.repeat(4097) }).success).toBe(false);
  });
  it.each(['Abcd1!?', 'abcdefgh', 'abcdef12', 'abcdef!?', 'abcdef1 ', '\u{1f600}'.repeat(3) + '1!'])(
    'rejects new passwords without eight characters, a digit and a symbol: %s',
    (password) => {
      expect(registerSchema.safeParse({ ...user, password }).success).toBe(false);
      expect(resetPasswordSchema.safeParse({ token: 'b'.repeat(64), password }).success).toBe(false);
    }
  );
  it.each(['Abcd12!?', 'abcdef1!', '1234567!', '\u{1f600}'.repeat(6) + '1!'])(
    'accepts the new policy for registration and reset: %s',
    (password) => {
      expect(registerSchema.safeParse({ ...user, password }).success).toBe(true);
      expect(resetPasswordSchema.safeParse({ token: 'b'.repeat(64), password }).success).toBe(true);
    }
  );
  it('preserves legacy login without applying new-password composition requirements', () => {
    expect(loginSchema.safeParse({ email: user.email, password: 'password123' }).success).toBe(true);
    expect(loginSchema.safeParse({ email: user.email, password: 'old-pass' }).success).toBe(true);
  });
  it('does not expose numeric technical limits in rejected-password messages', () => {
    const result = registerSchema.safeParse({ ...user, password: 'a'.repeat(71) + '1!' });
    expect(result.success).toBe(false);
    const messages = result.error.issues.map((issue) => issue.message).join(' ');
    expect(messages).not.toContain('72');
    expect(messages).not.toContain('bytes');
  });
});
