process.env.JWT_ACCESS_SECRET = 'browser-integration-only-access-not-for-deployment';
process.env.JWT_REFRESH_SECRET = 'browser-integration-only-refresh-not-for-deployment';
process.env.MFA_ENCRYPTION_SECRET = 'browser-integration-only-mfa-not-for-deployment';
const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/prisma');
const env = require('../src/config/env');
const auth = require('../src/modules/auth/auth.service');
const { authenticateRefreshToken } = require('../src/modules/auth/auth-session.service');
const { cookieOptions } = require('../src/modules/auth/browser-session');
const { hashToken, signRefreshToken } = require('../src/modules/auth/token.service');

const password = crypto.randomBytes(24).toString('base64url');
const origin = new URL(env.frontendBaseUrl).origin;
const browser = (path, cookie) => {
  const operation = request(app)
    .post(`/api/v1/auth/${path}`)
    .set('Origin', origin)
    .set('X-Session-Transport', 'cookie');
  return cookie ? operation.set('Cookie', cookie) : operation;
};
const cookieOf = (response) => response.headers['set-cookie'][0].split(';')[0];
let user, passwordHash;
async function login() {
  return browser('login').send({ email: user.email, password }).expect(200);
}
async function record(response) {
  const raw = decodeURIComponent(cookieOf(response).split('=')[1]);
  return prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(raw) } });
}

describe('PostgreSQL browser session lifecycle', () => {
  beforeAll(async () => {
    passwordHash = await bcrypt.hash(password, 12);
  });
  beforeEach(async () => {
    env.mfaAdminRequired = false;
    const role = await prisma.role.upsert({
      where: { name: 'BUYER' },
      update: {},
      create: { name: 'BUYER' }
    });
    const id = crypto.randomUUID();
    user = await prisma.user.create({
      data: {
        id,
        email: `browser-${id}@example.test`,
        name: 'Browser integration',
        passwordHash,
        roles: { create: { roleId: role.id } }
      }
    });
  });
  afterEach(async () => {
    await prisma.auditLog.deleteMany({ where: { OR: [{ actorId: user.id }, { entityId: user.id }] } });
    await prisma.user.delete({ where: { id: user.id } });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('returns only access credentials and binds the cookie to a database session', async () => {
    const response = await login();
    expect(response.body.data.tokens.refreshToken).toBeUndefined();
    expect((await record(response)).userId).toBe(user.id);
    await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${response.body.data.tokens.accessToken}`)
      .expect(200);
  });
  it('restores repeatedly without rotating, extending expiry or creating extra sessions', async () => {
    const response = await login();
    const before = await record(response);
    for (let index = 0; index < 3; index++) {
      const resumed = await browser('session', cookieOf(response)).send({}).expect(200);
      expect(resumed.body.data.user.id).toBe(user.id);
      expect(resumed.body.data.tokens.refreshToken).toBeUndefined();
      expect(resumed.headers['set-cookie']).toBeUndefined();
    }
    expect(await prisma.refreshToken.count({ where: { userId: user.id } })).toBe(1);
    expect((await record(response)).expiresAt).toEqual(before.expiresAt);
  });
  it('rotates and rejects both access and refresh credentials of the previous session', async () => {
    const initial = await login();
    const rotated = await browser('refresh', cookieOf(initial)).send({}).expect(200);
    expect(cookieOf(rotated)).not.toBe(cookieOf(initial));
    expect((await record(initial)).revokedAt).not.toBeNull();
    await browser('session', cookieOf(initial)).send({}).expect(401);
    await browser('session', cookieOf(rotated)).send({}).expect(200);
    await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${initial.body.data.tokens.accessToken}`)
      .expect(401);
  });
  it('revokes logout at the database and makes repeated logout harmless', async () => {
    const initial = await login();
    const loggedOut = await browser('logout', cookieOf(initial)).send({}).expect(200);
    expect(loggedOut.body.data.revoked).toBe(true);
    expect(loggedOut.headers['set-cookie'][0]).toContain('HttpOnly');
    await browser('session', cookieOf(initial)).send({}).expect(401);
    await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${initial.body.data.tokens.accessToken}`)
      .expect(401);
    const repeated = await browser('logout', cookieOf(initial)).send({}).expect(200);
    expect(repeated.body.data.revoked).toBe(false);
  });
  it('never authorizes business endpoints with the cookie alone', async () => {
    const initial = await login();
    await request(app).get('/api/v1/users/me').set('Cookie', cookieOf(initial)).expect(401);
  });
  it('binds private-media authentication to the current token hash and database session', async () => {
    const initial = await login();
    const raw = decodeURIComponent(cookieOf(initial).split('=')[1]);
    const session = await record(initial);
    expect((await authenticateRefreshToken(raw)).user.id).toBe(user.id);
    await prisma.refreshToken.update({
      where: { id: session.id },
      data: { tokenHash: hashToken('retired-fixture-token') }
    });
    await expect(authenticateRefreshToken(raw)).rejects.toMatchObject({ statusCode: 401 });
    await prisma.refreshToken.update({
      where: { id: session.id },
      data: { tokenHash: hashToken(raw), revokedAt: new Date() }
    });
    await expect(authenticateRefreshToken(raw)).rejects.toMatchObject({ statusCode: 401 });
  });
  it('does not bypass MFA for private-media cookie authentication', async () => {
    const initial = await login();
    const raw = decodeURIComponent(cookieOf(initial).split('=')[1]);
    const session = await record(initial);
    const enabledAt = new Date();
    await prisma.userMfa.create({ data: { userId: user.id, enabledAt } });
    await expect(authenticateRefreshToken(raw)).rejects.toMatchObject({ statusCode: 401 });
    await prisma.refreshToken.update({ where: { id: session.id }, data: { mfaVerifiedAt: enabledAt } });
    expect((await authenticateRefreshToken(raw)).user.id).toBe(user.id);
  });
  it('rejects CSRF and body injection without changing the stored session', async () => {
    const initial = await login();
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', origin)
      .set('Cookie', cookieOf(initial))
      .send({})
      .expect(403);
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', 'https://attacker.example.test')
      .set('X-Session-Transport', 'cookie')
      .set('Cookie', cookieOf(initial))
      .send({})
      .expect(403);
    await browser('refresh', cookieOf(initial)).send({ refreshToken: 'injected' }).expect(400);
    expect((await record(initial)).revokedAt).toBeNull();
    expect(await prisma.refreshToken.count({ where: { userId: user.id } })).toBe(1);
  });
  it('refuses expired database sessions despite an otherwise valid JWT', async () => {
    const initial = await login();
    const session = await record(initial);
    await prisma.refreshToken.update({
      where: { id: session.id },
      data: { expiresAt: new Date(Date.now() - 1000) }
    });
    await browser('session', cookieOf(initial)).send({}).expect(401);
  });
  it('refuses deactivated users', async () => {
    const initial = await login();
    await prisma.user.update({ where: { id: user.id }, data: { status: 'SUSPENDED' } });
    await browser('session', cookieOf(initial)).send({}).expect(401);
  });
  it('rejects forged, mismatched, and malformed cookies', async () => {
    const initial = await login();
    const mismatched = signRefreshToken(user, crypto.randomUUID());
    for (const raw of ['not-a-jwt', mismatched, '%E0%A4%A']) {
      await browser('session', `${cookieOptions().name}=${raw}`).send({}).expect(401);
    }
    expect((await record(initial)).revokedAt).toBeNull();
  });
  it('preserves the existing explicit-token API transport', async () => {
    const initial = await auth.login({ email: user.email, password });
    const rotated = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: initial.tokens.refreshToken })
      .expect(200);
    expect(rotated.body.data.tokens.refreshToken).toBeDefined();
    expect(rotated.headers['set-cookie']).toBeUndefined();
  });
  it('refuses restoration without the MFA proof of the current enrollment', async () => {
    const initial = await login();
    const session = await record(initial);
    const enabledAt = new Date();
    await prisma.userMfa.create({ data: { userId: user.id, enabledAt } });
    await browser('session', cookieOf(initial)).send({}).expect(401);
    await prisma.refreshToken.update({ where: { id: session.id }, data: { mfaVerifiedAt: enabledAt } });
    const restored = await browser('session', cookieOf(initial)).send({}).expect(200);
    expect(restored.body.data.user.mfaEnabled).toBe(true);
  });
});
