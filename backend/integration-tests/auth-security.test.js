process.env.JWT_ACCESS_SECRET = 'integration-only-access-key-not-for-deployment-2026';
process.env.JWT_REFRESH_SECRET = 'integration-only-refresh-key-not-for-deployment-2026';

const crypto = require('crypto');
const bcrypt = require('bcrypt');
const request = require('supertest');
const app = require('../src/app');
const env = require('../src/config/env');
const prisma = require('../src/config/prisma');
const auth = require('../src/modules/auth/auth.service');
const { authenticateAccessToken } = require('../src/modules/auth/auth-session.service');
const { hashToken } = require('../src/modules/auth/token.service');

const ids = [crypto.randomUUID(), crypto.randomUUID()];
const emails = ids.map((id) => `security-${id}@example.test`);
const password = crypto.randomBytes(24).toString('base64url');
const login = (index = 0) => auth.login({ email: emails[index], password });

describe('PostgreSQL authentication and ownership security', () => {
  beforeAll(async () => {
    const role = await prisma.role.upsert({
      where: { name: 'BUYER' },
      update: {},
      create: { name: 'BUYER' }
    });
    const passwordHash = await bcrypt.hash(password, 12);
    for (const [index, id] of ids.entries()) {
      await prisma.user.create({
        data: {
          id,
          email: emails[index],
          name: 'Security integration buyer',
          passwordHash,
          roles: { create: { roleId: role.id } }
        }
      });
    }
  });
  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });
  it('allows exactly one concurrent refresh and revokes the original access token', async () => {
    const original = await login();
    const results = await Promise.allSettled([
      auth.refresh({ refreshToken: original.tokens.refreshToken }),
      auth.refresh({ refreshToken: original.tokens.refreshToken })
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason.statusCode).toBe(401);
    await expect(authenticateAccessToken(original.tokens.accessToken)).rejects.toMatchObject({
      statusCode: 401
    });
    const next = results.find((result) => result.status === 'fulfilled').value;
    expect((await authenticateAccessToken(next.tokens.accessToken)).user.id).toBe(ids[0]);
  });
  it('revokes access immediately after logout', async () => {
    const session = await login();
    expect((await auth.logout({ refreshToken: session.tokens.refreshToken })).revoked).toBe(true);
    await expect(authenticateAccessToken(session.tokens.accessToken)).rejects.toMatchObject({
      statusCode: 401
    });
    await expect(auth.refresh({ refreshToken: session.tokens.refreshToken })).rejects.toMatchObject({
      statusCode: 401
    });
  });
  it('consumes email verification once under concurrent requests', async () => {
    const token = crypto.randomBytes(32).toString('hex');
    await prisma.emailVerificationToken.create({
      data: { userId: ids[0], tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 60_000) }
    });
    const results = await Promise.allSettled([
      auth.confirmEmailVerification({ token }),
      auth.confirmEmailVerification({ token })
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason.statusCode).toBe(401);
  });
  it('rejects disabled accounts even with a cryptographically valid access token', async () => {
    const session = await login(1);
    await prisma.user.update({ where: { id: ids[1] }, data: { status: 'SUSPENDED' } });
    try {
      await expect(authenticateAccessToken(session.tokens.accessToken)).rejects.toMatchObject({
        statusCode: 403
      });
    } finally {
      await prisma.user.update({ where: { id: ids[1] }, data: { status: 'ACTIVE' } });
    }
  });
  it('blocks admin APIs and reading another buyer verification document', async () => {
    const session = await login(1);
    const document = await prisma.verificationRequest.create({
      data: {
        userId: ids[0],
        documentType: 'PERSONAL_ID',
        documentUrl: 'storage://verification-documents/security-fixture.pdf'
      }
    });
    const authorization = `Bearer ${session.tokens.accessToken}`;
    await request(app).get('/api/v1/verifications').set('Authorization', authorization).expect(403);
    await request(app)
      .get(`/api/v1/verifications/${document.id}/document`)
      .set('Authorization', authorization)
      .expect(403);
  });
  it('blocks arbitrary document URLs in production without writing a request', async () => {
    const session = await login(1);
    const previous = env.nodeEnv;
    env.nodeEnv = 'production';
    try {
      await request(app)
        .post('/api/v1/verifications')
        .set('Authorization', `Bearer ${session.tokens.accessToken}`)
        .send({ documentType: 'PERSONAL_ID', documentUrl: 'https://attacker.test/private.pdf' })
        .expect(410);
      expect(await prisma.verificationRequest.count({ where: { userId: ids[1] } })).toBe(0);
    } finally {
      env.nodeEnv = previous;
    }
  });
  it('consumes a password reset once and revokes every pre-reset session', async () => {
    const sessions = [await login(), await login()];
    const token = crypto.randomBytes(32).toString('hex');
    await prisma.passwordResetToken.create({
      data: { userId: ids[0], tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 60_000) }
    });
    const newPassword = crypto.randomBytes(24).toString('base64url');
    const results = await Promise.allSettled([
      auth.resetPassword({ token, password: newPassword }),
      auth.resetPassword({ token, password: newPassword })
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason.statusCode).toBe(401);
    for (const session of sessions) {
      await expect(authenticateAccessToken(session.tokens.accessToken)).rejects.toMatchObject({
        statusCode: 401
      });
      await expect(auth.refresh({ refreshToken: session.tokens.refreshToken })).rejects.toMatchObject({
        statusCode: 401
      });
    }
    await expect(login()).rejects.toMatchObject({ statusCode: 401 });
    expect((await auth.login({ email: emails[0], password: newPassword })).user.id).toBe(ids[0]);
  });
});
