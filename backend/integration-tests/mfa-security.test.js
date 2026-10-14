process.env.JWT_ACCESS_SECRET = 'integration-only-access-key-not-for-deployment-2026';
process.env.JWT_REFRESH_SECRET = 'integration-only-refresh-key-not-for-deployment-2026';
process.env.MFA_ENCRYPTION_SECRET = 'integration-only-mfa-encryption-not-for-deployment-2026';
const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const OTPAuth = require('otpauth');
const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/prisma');
const env = require('../src/config/env');
const auth = require('../src/modules/auth/auth.service');
const mfa = require('../src/modules/auth/mfa.service');
const { authenticateAccessToken } = require('../src/modules/auth/auth-session.service');
const { hashToken } = require('../src/modules/auth/token.service');
let user;
let session;
let passwordHash;
const password = crypto.randomBytes(24).toString('base64url');
const headers = (data = session) => ({ Authorization: `Bearer ${data.tokens.accessToken}` });
const sessionId = async (data = session) =>
  (await authenticateAccessToken(data.tokens.accessToken, { allowEnrollment: true })).sessionId;
const signIn = (mfaCode) => auth.login({ email: user.email, password, ...(mfaCode ? { mfaCode } : {}) });
async function enroll() {
  const id = await sessionId();
  const setup = await mfa.startSetup(user.id, id, { password });
  const authenticator = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setup.secret) });
  const result = await mfa.confirmSetup(user.id, id, { code: authenticator.generate() });
  return { setup, authenticator, ...result };
}

describe('PostgreSQL MFA security and concurrency', () => {
  beforeAll(async () => {
    passwordHash = await bcrypt.hash(password, 12);
  });
  beforeEach(async () => {
    env.mfaAdminRequired = false;
    const role = await prisma.role.upsert({
      where: { name: 'ADMIN' },
      update: {},
      create: { name: 'ADMIN' }
    });
    const id = crypto.randomUUID();
    user = await prisma.user.create({
      data: {
        id,
        email: `mfa-${id}@example.test`,
        name: 'MFA integration Admin',
        passwordHash,
        roles: { create: { roleId: role.id } }
      }
    });
    session = await signIn();
  });
  afterEach(async () => {
    env.mfaAdminRequired = false;
    await prisma.auditLog.deleteMany({ where: { actorId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('keeps MFA status private and requires authentication on all five routes', async () => {
    await request(app).get('/api/v1/auth/mfa').expect(401);
    for (const route of ['setup', 'confirm', 'disable', 'recovery-codes']) {
      await request(app).post(`/api/v1/auth/mfa/${route}`).send({}).expect(401);
    }
    const response = await request(app).get('/api/v1/auth/mfa').set(headers()).expect(200);
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.body.data).toEqual({ enabled: false, required: false, recoveryCodesRemaining: 0 });
  });
  it('enrolls through HTTP, encrypts the secret and restricts other sessions', async () => {
    const other = await signIn();
    const setupResponse = await request(app)
      .post('/api/v1/auth/mfa/setup')
      .set(headers())
      .send({ password })
      .expect(200);
    const setup = setupResponse.body.data;
    const token = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setup.secret) }).generate();
    const confirmed = await request(app)
      .post('/api/v1/auth/mfa/confirm')
      .set(headers())
      .send({ code: token })
      .expect(200);
    expect(confirmed.body.data.recoveryCodes.length).toBe(10);
    expect(confirmed.body.data.user.mfaEnabled).toBe(true);
    const state = await prisma.userMfa.findUnique({ where: { userId: user.id } });
    expect(state.secretEncrypted.includes(setup.secret)).toBe(false);
    expect(state.recoveryCodeHashes.includes(confirmed.body.data.recoveryCodes[0])).toBe(false);
    expect(state.pendingEncrypted).toBeNull();
    await request(app).get('/api/v1/users/me').set(headers()).expect(200);
    await request(app).get('/api/v1/users/me').set(headers(other)).expect(401);
    await expect(auth.refresh({ refreshToken: other.tokens.refreshToken })).rejects.toMatchObject({
      statusCode: 401
    });
  });
  it('does not issue tokens when a second factor is missing, and accepts a real fresh TOTP', async () => {
    const enrolled = await enroll();
    expect(await signIn()).toEqual({ mfaRequired: true });
    const code = enrolled.authenticator.generate({ timestamp: Date.now() + 30000 });
    const result = await signIn(code);
    expect((await authenticateAccessToken(result.tokens.accessToken)).user.mfaEnabled).toBe(true);
    await expect(signIn(code)).rejects.toMatchObject({ statusCode: 401 });
  });
  it('allows only one of two simultaneous login attempts to consume a recovery code', async () => {
    const enrolled = await enroll();
    const results = await Promise.allSettled([
      signIn(enrolled.recoveryCodes[0]),
      signIn(enrolled.recoveryCodes[0])
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason.statusCode).toBe(401);
    expect((await prisma.userMfa.findUnique({ where: { userId: user.id } })).recoveryCodeHashes).toHaveLength(
      9
    );
  });
  it('commits failed-factor counters across transactions and blocks a correct code during cooldown', async () => {
    const enrolled = await enroll();
    const invalid = '00000000-00000000-00000000-00000000';
    for (let attempt = 1; attempt <= 5; attempt++) {
      await expect(signIn(invalid)).rejects.toMatchObject({ statusCode: attempt === 5 ? 429 : 401 });
    }
    const state = await prisma.userMfa.findUnique({ where: { userId: user.id } });
    expect(state.failedAttempts).toBe(5);
    expect(state.blockedUntil.getTime()).toBeGreaterThan(Date.now());
    await expect(signIn(enrolled.recoveryCodes[0])).rejects.toMatchObject({ statusCode: 429 });
  });
  it('requires proof on refresh and preserves it when rotating a verified session', async () => {
    const enrolled = await enroll();
    const loggedIn = await signIn(enrolled.recoveryCodes[0]);
    const initial = await prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(loggedIn.tokens.refreshToken) }
    });
    const refreshed = await auth.refresh({ refreshToken: loggedIn.tokens.refreshToken });
    const rotated = await prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshed.tokens.refreshToken) }
    });
    expect(rotated.mfaVerifiedAt).toEqual(initial.mfaVerifiedAt);
    await prisma.refreshToken.update({ where: { id: rotated.id }, data: { mfaVerifiedAt: null } });
    await expect(auth.refresh({ refreshToken: refreshed.tokens.refreshToken })).rejects.toMatchObject({
      statusCode: 401
    });
    await request(app).get('/api/v1/auth/mfa').set(headers(refreshed)).expect(401);
  });
  it('keeps MFA enabled after password reset and does not create a bypass session', async () => {
    const enrolled = await enroll();
    const token = crypto.randomBytes(32).toString('hex');
    await prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 60000) }
    });
    const nextPassword = crypto.randomBytes(24).toString('base64url');
    await auth.resetPassword({ token, password: nextPassword });
    expect(await auth.login({ email: user.email, password: nextPassword })).toEqual({ mfaRequired: true });
    await request(app).get('/api/v1/users/me').set(headers()).expect(401);
    const result = await auth.login({
      email: user.email,
      password: nextPassword,
      mfaCode: enrolled.recoveryCodes[0]
    });
    expect(result.user.mfaEnabled).toBe(true);
  });
  it('restricts unenrolled mandatory Admin sessions to MFA and forbids disabling after enrollment', async () => {
    env.mfaAdminRequired = true;
    await request(app).get('/api/v1/users/me').set(headers()).expect(403);
    await request(app).get('/api/v1/auth/mfa').set(headers()).expect(200);
    const enrolled = await enroll();
    await request(app).get('/api/v1/users/me').set(headers()).expect(200);
    await request(app)
      .post('/api/v1/auth/mfa/disable')
      .set(headers())
      .send({ password, code: enrolled.recoveryCodes[0] })
      .expect(403);
  });
  it('rejects stolen access-only sessions when enrolling and confirmation from a different session', async () => {
    const id = await sessionId();
    await expect(mfa.startSetup(user.id, id, { password: 'incorrect' })).rejects.toMatchObject({
      statusCode: 401
    });
    const setup = await mfa.startSetup(user.id, id, { password });
    const other = await signIn();
    const code = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setup.secret) }).generate();
    await expect(mfa.confirmSetup(user.id, await sessionId(other), { code })).rejects.toMatchObject({
      statusCode: 401
    });
  });
  it('allows only one concurrent enrollment confirmation', async () => {
    const id = await sessionId();
    const setup = await mfa.startSetup(user.id, id, { password });
    const code = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setup.secret) }).generate();
    const results = await Promise.allSettled([
      mfa.confirmSetup(user.id, id, { code }),
      mfa.confirmSetup(user.id, id, { code })
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason.statusCode).toBe(409);
    expect(await prisma.auditLog.count({ where: { actorId: user.id, action: 'MFA_ENABLED' } })).toBe(1);
  });
  it('replaces recovery codes, revokes other sessions and permits optional disable only with fresh proof', async () => {
    const enrolled = await enroll();
    const other = await signIn(enrolled.recoveryCodes[0]);
    const replacement = await mfa.regenerateRecoveryCodes(user.id, await sessionId(), {
      password,
      code: enrolled.recoveryCodes[1]
    });
    await expect(signIn(enrolled.recoveryCodes[2])).rejects.toMatchObject({ statusCode: 401 });
    await request(app).get('/api/v1/users/me').set(headers(other)).expect(401);
    expect(replacement.recoveryCodes).toHaveLength(10);
    const disabled = await mfa.disable(user.id, await sessionId(), {
      password,
      code: replacement.recoveryCodes[0]
    });
    expect(disabled.enabled).toBe(false);
    expect((await signIn()).user.mfaEnabled).toBe(false);
  });
});
