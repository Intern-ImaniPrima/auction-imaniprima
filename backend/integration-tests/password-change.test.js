process.env.JWT_ACCESS_SECRET = 'integration-only-access-key-not-for-deployment-2026';
process.env.JWT_REFRESH_SECRET = 'integration-only-refresh-key-not-for-deployment-2026';

const crypto = require('crypto');
const bcrypt = require('bcrypt');
const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/prisma');
const auth = require('../src/modules/auth/auth.service');
const { authenticateAccessToken } = require('../src/modules/auth/auth-session.service');

const id = crypto.randomUUID();
const email = `password-change-${id}@example.test`;
const oldPassword = `Old-${crypto.randomBytes(12).toString('base64url')}#1`;
const newPassword = `New-${crypto.randomBytes(12).toString('base64url')}#2`;
const change = (token, body) =>
  request(app)
    .post('/api/v1/auth/password/change')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', crypto.randomUUID())
    .send(body);

describe('PostgreSQL signed-in password change (ASVS V6.2.2, V6.2.3)', () => {
  beforeAll(async () => {
    const role = await prisma.role.upsert({
      where: { name: 'BUYER' },
      update: {},
      create: { name: 'BUYER' }
    });
    await prisma.user.create({
      data: {
        id,
        email,
        name: 'Password change integration buyer',
        passwordHash: await bcrypt.hash(oldPassword, 12),
        roles: { create: { roleId: role.id } }
      }
    });
  });
  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { OR: [{ actorId: id }, { entityId: id }] } });
    await prisma.userPasswordThrottle.deleteMany({ where: { userId: id } });
    await prisma.refreshToken.deleteMany({ where: { userId: id } });
    await prisma.user.deleteMany({ where: { id } });
    await prisma.$disconnect();
  });

  it('requires an authenticated session', async () => {
    const response = await request(app)
      .post('/api/v1/auth/password/change')
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ currentPassword: oldPassword, newPassword });
    expect(response.status).toBe(401);
  });

  it('rejects a wrong current password, counts it like a failed login and keeps the password', async () => {
    const session = await auth.login({ email, password: oldPassword });
    const response = await change(session.tokens.accessToken, {
      currentPassword: 'Wrong-password#1',
      newPassword
    });
    expect(response.status).toBe(400);
    expect((await prisma.userPasswordThrottle.findUnique({ where: { userId: id } })).failedAttempts).toBe(1);
    expect(
      await bcrypt.compare(oldPassword, (await prisma.user.findUnique({ where: { id } })).passwordHash)
    ).toBe(true);
  });

  it('rejects reusing the current password as the new one', async () => {
    const session = await auth.login({ email, password: oldPassword });
    const response = await change(session.tokens.accessToken, {
      currentPassword: oldPassword,
      newPassword: oldPassword
    });
    expect(response.status).toBe(400);
  });

  it('changes the password, revokes every other session and returns a fresh one', async () => {
    const current = await auth.login({ email, password: oldPassword });
    const other = await auth.login({ email, password: oldPassword });
    const response = await change(current.tokens.accessToken, { currentPassword: oldPassword, newPassword });
    expect(response.status).toBe(200);
    expect(response.body.data.tokens.accessToken).toBeTruthy();

    await expect(authenticateAccessToken(current.tokens.accessToken)).rejects.toMatchObject({
      statusCode: 401
    });
    await expect(authenticateAccessToken(other.tokens.accessToken)).rejects.toMatchObject({
      statusCode: 401
    });
    await expect(auth.refresh({ refreshToken: other.tokens.refreshToken })).rejects.toMatchObject({
      statusCode: 401
    });
    expect((await authenticateAccessToken(response.body.data.tokens.accessToken)).user.id).toBe(id);

    await expect(auth.login({ email, password: oldPassword })).rejects.toMatchObject({ statusCode: 401 });
    expect((await auth.login({ email, password: newPassword })).user.id).toBe(id);
    expect(await prisma.userPasswordThrottle.findUnique({ where: { userId: id } })).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: 'AUTH_PASSWORD_CHANGED', entityId: id } })).toBe(1);
  });
});

describe('PostgreSQL password change against concurrent session revocation (review P2)', () => {
  const raceId = crypto.randomUUID();
  const raceEmail = `password-race-${raceId}@example.test`;
  let current = `Race-${crypto.randomBytes(9).toString('base64url')}#1`;
  const fresh = () => `Next-${crypto.randomBytes(9).toString('base64url')}#2`;
  const sessionAuth = async (token) => {
    const { sessionId } = await authenticateAccessToken(token);
    return { userId: raceId, sessionId, roles: ['BUYER'] };
  };
  const storedHash = async () => (await prisma.user.findUnique({ where: { id: raceId } })).passwordHash;

  beforeAll(async () => {
    const role = await prisma.role.upsert({
      where: { name: 'BUYER' },
      update: {},
      create: { name: 'BUYER' }
    });
    await prisma.user.create({
      data: {
        id: raceId,
        email: raceEmail,
        name: 'Password race integration buyer',
        passwordHash: await bcrypt.hash(current, 12),
        roles: { create: { roleId: role.id } }
      }
    });
  });
  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { OR: [{ actorId: raceId }, { entityId: raceId }] } });
    await prisma.userPasswordThrottle.deleteMany({ where: { userId: raceId } });
    await prisma.refreshToken.deleteMany({ where: { userId: raceId } });
    await prisma.user.deleteMany({ where: { id: raceId } });
  });

  it('rejects a request that passed the middleware just before its session was logged out', async () => {
    const session = await auth.login({ email: raceEmail, password: current });
    const caller = await sessionAuth(session.tokens.accessToken);
    await auth.logout({ refreshToken: session.tokens.refreshToken });
    await expect(
      auth.changePassword(caller, { currentPassword: current, newPassword: fresh() })
    ).rejects.toMatchObject({
      statusCode: 401
    });
    expect(await bcrypt.compare(current, await storedHash())).toBe(true);
  });

  it('rejects the old session after refresh rotation', async () => {
    const session = await auth.login({ email: raceEmail, password: current });
    const caller = await sessionAuth(session.tokens.accessToken);
    await auth.refresh({ refreshToken: session.tokens.refreshToken });
    await expect(
      auth.changePassword(caller, { currentPassword: current, newPassword: fresh() })
    ).rejects.toMatchObject({
      statusCode: 401
    });
    expect(await bcrypt.compare(current, await storedHash())).toBe(true);
  });

  it('keeps a consistent outcome when logout and password change race (5 rounds)', async () => {
    for (let round = 0; round < 5; round += 1) {
      const session = await auth.login({ email: raceEmail, password: current });
      const caller = await sessionAuth(session.tokens.accessToken);
      const next = fresh();
      const [changed] = await Promise.allSettled([
        auth.changePassword(caller, { currentPassword: current, newPassword: next }),
        auth.logout({ refreshToken: session.tokens.refreshToken })
      ]);
      // The old session never survives, whichever side won.
      await expect(authenticateAccessToken(session.tokens.accessToken)).rejects.toMatchObject({
        statusCode: 401
      });
      if (changed.status === 'fulfilled') {
        expect(await bcrypt.compare(next, await storedHash())).toBe(true);
        expect((await authenticateAccessToken(changed.value.tokens.accessToken)).user.id).toBe(raceId);
        current = next;
      } else {
        expect(changed.reason.statusCode).toBe(401);
        expect(await bcrypt.compare(current, await storedHash())).toBe(true);
      }
    }
  });
});
