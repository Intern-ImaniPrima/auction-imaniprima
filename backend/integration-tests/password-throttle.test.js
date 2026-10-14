process.env.JWT_ACCESS_SECRET = 'integration-only-access-key-not-for-deployment-2026';
process.env.JWT_REFRESH_SECRET = 'integration-only-refresh-key-not-for-deployment-2026';
process.env.MFA_ENCRYPTION_SECRET = 'integration-only-mfa-encryption-not-for-deployment-2026';
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const bcrypt = require('bcrypt');
const OTPAuth = require('otpauth');
const request = require('supertest');
const app = require('../src/app');
const env = require('../src/config/env');
const prisma = require('../src/config/prisma');
const auth = require('../src/modules/auth/auth.service');
const mfa = require('../src/modules/auth/mfa.service');
const { authenticateAccessToken } = require('../src/modules/auth/auth-session.service');
const { hashToken } = require('../src/modules/auth/token.service');
const throttle = require('../src/modules/auth/password-throttle.service');

const password = crypto.randomBytes(24).toString('base64url');
const wrong = 'incorrect integration password';
let passwordHash;
let users;
const signIn = (index = 0, value = password, mfaCode) =>
  auth.login({ email: users[index].email, password: value, ...(mfaCode ? { mfaCode } : {}) });
const getState = (index = 0) =>
  prisma.userPasswordThrottle.findUnique({ where: { userId: users[index].id } });
const expectRejected = async (operation) =>
  expect(operation).rejects.toMatchObject({ statusCode: 401, message: 'Invalid email or password' });
async function block(index = 0) {
  for (let attempt = 0; attempt < throttle.FAILURE_LIMIT; attempt++) {
    await expectRejected(signIn(index, wrong));
  }
}
async function enroll(session) {
  const id = (await authenticateAccessToken(session.tokens.accessToken)).sessionId;
  const setup = await mfa.startSetup(users[0].id, id, { password });
  const authenticator = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setup.secret) });
  const confirmed = await mfa.confirmSetup(users[0].id, id, { code: authenticator.generate() });
  return { id, ...confirmed };
}

describe('PostgreSQL password throttling and MFA reauthentication', () => {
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
    users = [];
    for (let index = 0; index < 2; index++) {
      const id = crypto.randomUUID();
      users.push(
        await prisma.user.create({
          data: {
            id,
            email: `password-throttle-${id}@example.test`,
            name: 'Password throttle integration',
            passwordHash,
            roles: { create: { roleId: role.id } }
          }
        })
      );
    }
  });
  afterEach(async () => {
    const ids = users.map((user) => user.id);
    await prisma.auditLog.deleteMany({ where: { entityType: 'USER', entityId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('commits failed password counts and refuses correct credentials during cooldown', async () => {
    await block();
    const state = await getState();
    expect(state.failedAttempts).toBe(5);
    expect(state.blockedUntil.getTime()).toBeGreaterThan(Date.now());
    await expectRejected(signIn());
    expect((await getState()).blockedUntil).toEqual(state.blockedUntil);
    expect(await prisma.refreshToken.count({ where: { userId: users[0].id } })).toBe(0);
    const audit = await prisma.auditLog.findMany({ where: { entityId: users[0].id } });
    expect(audit).toHaveLength(1);
    expect(audit[0].actorId).toBeNull();
    expect(audit[0].action).toBe('AUTH_PASSWORD_COOLDOWN_STARTED');
    expect(JSON.stringify(audit)).not.toContain(wrong);
    expect(JSON.stringify(audit)).not.toContain(users[0].email);
  });
  it('uses identical HTTP status and message for wrong, unknown and throttled accounts', async () => {
    const failure = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: users[0].email, password: wrong })
      .expect(401);
    const unknown = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: `${crypto.randomUUID()}@example.test`, password: wrong })
      .expect(401);
    for (let index = 1; index < 5; index++) await expectRejected(signIn(0, wrong));
    const blocked = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: users[0].email, password })
      .expect(401);
    expect(failure.body.message).toBe(unknown.body.message);
    expect(blocked.body.message).toBe(unknown.body.message);
    expect(blocked.body.data).toBeUndefined();
    expect(blocked.body.errors).toBeUndefined();
    expect(blocked.headers['cache-control']).toContain('no-store');
    expect(
      await prisma.userPasswordThrottle.count({ where: { userId: { in: users.map((user) => user.id) } } })
    ).toBe(1);
  });
  it('keeps other accounts and already authenticated sessions available', async () => {
    const existing = await signIn();
    await block();
    expect((await signIn(1)).user.id).toBe(users[1].id);
    expect((await authenticateAccessToken(existing.tokens.accessToken)).user.id).toBe(users[0].id);
    expect((await auth.refresh({ refreshToken: existing.tokens.refreshToken })).user.id).toBe(users[0].id);
    expect(await getState(1)).toBeNull();
  });
  it('serializes concurrent failures without losing increments or repeating lockout audits', async () => {
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => signIn(0, wrong)));
    expect(results.every((result) => result.status === 'rejected' && result.reason.statusCode === 401)).toBe(
      true
    );
    expect((await getState()).failedAttempts).toBe(5);
    expect(
      await prisma.auditLog.count({
        where: { entityId: users[0].id, action: 'AUTH_PASSWORD_COOLDOWN_STARTED' }
      })
    ).toBe(1);
  });
  it('enforces an existing database block in a fresh Node process', async () => {
    await block();
    const output = await new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          '-e',
          `
        const auth = require('./src/modules/auth/auth.service');
        const prisma = require('./src/config/prisma');
        auth.login({email: process.env.QA_THROTTLE_EMAIL, password: process.env.QA_THROTTLE_PASSWORD})
          .then(() => { process.stdout.write('UNEXPECTED_LOGIN'); process.exitCode = 1; })
          .catch(error => { process.stdout.write(String(error.statusCode)); process.exitCode = error.statusCode === 401 ? 0 : 1; })
          .finally(() => prisma.$disconnect());
      `
        ],
        {
          cwd: require('node:path').resolve(__dirname, '..'),
          env: { ...process.env, QA_THROTTLE_EMAIL: users[0].email, QA_THROTTLE_PASSWORD: password },
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore']
        }
      );
      let value = '';
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('Fresh process verification timed out'));
      }, 10000);
      child.stdout.on('data', (data) => {
        value += data.toString();
      });
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        code === 0 ? resolve(value) : reject(new Error('Fresh process verification failed'));
      });
    });
    expect(output).toBe('401');
  });
  it('clears previous failures after successful password verification', async () => {
    for (let attempt = 0; attempt < 4; attempt++) await expectRejected(signIn(0, wrong));
    const result = await signIn();
    expect(result.user.id).toBe(users[0].id);
    expect(result.user.passwordThrottle).toBeUndefined();
    expect(await getState()).toBeNull();
    await expectRejected(signIn(0, wrong));
    expect((await getState()).failedAttempts).toBe(1);
  });
  it('permits recovery after cooldown and restarts stale observation windows', async () => {
    await block();
    await prisma.userPasswordThrottle.update({
      where: { userId: users[0].id },
      data: { blockedUntil: new Date(Date.now() - 1) }
    });
    expect((await signIn()).user.id).toBe(users[0].id);
    await expectRejected(signIn(0, wrong));
    await prisma.userPasswordThrottle.update({
      where: { userId: users[0].id },
      data: { failedAttempts: 4, windowStartedAt: new Date(Date.now() - throttle.WINDOW_MS - 1) }
    });
    await expectRejected(signIn(0, wrong));
    expect((await getState()).failedAttempts).toBe(1);
  });
  it('shares password failure limits between MFA setup and login without enabling MFA', async () => {
    const session = await signIn();
    const id = (await authenticateAccessToken(session.tokens.accessToken)).sessionId;
    for (let attempt = 0; attempt < 3; attempt++)
      await expectRejected(mfa.startSetup(users[0].id, id, { password: wrong }));
    for (let attempt = 0; attempt < 2; attempt++) await expectRejected(signIn(0, wrong));
    await expectRejected(mfa.startSetup(users[0].id, id, { password }));
    expect(await prisma.userMfa.findUnique({ where: { userId: users[0].id } })).toBeNull();
    expect((await getState()).failedAttempts).toBe(5);
  });
  it('throttles MFA disable and recovery-code regeneration together, before consuming a factor', async () => {
    const session = await signIn();
    const enrolled = await enroll(session);
    for (let attempt = 0; attempt < 3; attempt++)
      await expectRejected(
        mfa.disable(users[0].id, enrolled.id, { password: wrong, code: enrolled.recoveryCodes[0] })
      );
    for (let attempt = 0; attempt < 2; attempt++)
      await expectRejected(
        mfa.regenerateRecoveryCodes(users[0].id, enrolled.id, {
          password: wrong,
          code: enrolled.recoveryCodes[0]
        })
      );
    await expectRejected(
      mfa.disable(users[0].id, enrolled.id, { password, code: enrolled.recoveryCodes[0] })
    );
    expect(
      (await prisma.userMfa.findUnique({ where: { userId: users[0].id } })).recoveryCodeHashes
    ).toHaveLength(10);
    expect((await getState()).failedAttempts).toBe(5);
  });
  it('keeps MFA failure counters independent from correct-password verification', async () => {
    const session = await signIn();
    const enrolled = await enroll(session);
    await expectRejected(signIn(0, wrong));
    expect(await signIn()).toEqual({ mfaRequired: true });
    expect(await getState()).toBeNull();
    await expect(signIn(0, password, '00000000-00000000-00000000-00000000')).rejects.toMatchObject({
      statusCode: 401
    });
    expect(await getState()).toBeNull();
    expect((await prisma.userMfa.findUnique({ where: { userId: users[0].id } })).failedAttempts).toBe(1);
    expect((await signIn(0, password, enrolled.recoveryCodes[0])).user.mfaEnabled).toBe(true);
  });
  it('clears password cooldown through a valid reset without bypassing MFA or revocation', async () => {
    const session = await signIn();
    const enrolled = await enroll(session);
    await block();
    const token = crypto.randomBytes(32).toString('hex');
    await prisma.passwordResetToken.create({
      data: { userId: users[0].id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 60000) }
    });
    const nextPassword = crypto.randomBytes(24).toString('base64url');
    await expect(auth.resetPassword({ token: 'invalid', password: nextPassword })).rejects.toMatchObject({
      statusCode: 401
    });
    expect((await getState()).failedAttempts).toBe(5);
    await auth.resetPassword({ token, password: nextPassword });
    expect(await getState()).toBeNull();
    await expect(authenticateAccessToken(session.tokens.accessToken)).rejects.toMatchObject({
      statusCode: 401
    });
    expect(await signIn(0, nextPassword)).toEqual({ mfaRequired: true });
    expect((await signIn(0, nextPassword, enrolled.recoveryCodes[0])).user.mfaEnabled).toBe(true);
  });
});
