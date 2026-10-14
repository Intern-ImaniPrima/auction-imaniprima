const prisma = require('../../config/prisma');
const env = require('../../config/env');
const HttpError = require('../../utils/http-error');
const { isRetryableTransactionError } = require('../../utils/transaction-lock');
const { serializeUser, userWithRolesInclude } = require('./auth.serializer');
const { verifyAccessToken } = require('./token.service');
const { assertSessionMfa } = require('./mfa-policy');

async function withUserAuthLock(userId, operation) {
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('lock_timeout', ${`${env.authLockTimeoutMs}ms`}, true)`;
      await tx.$queryRaw`SELECT id FROM users WHERE id = CAST(${userId} AS uuid) FOR UPDATE`;
      return operation(tx);
    });
  } catch (error) {
    if (isRetryableTransactionError(error)) {
      throw new HttpError(409, 'Authentication is being processed. Please retry');
    }
    throw error;
  }
}

async function authenticateAccessToken(token, options) {
  const payload = verifyAccessToken(token);
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(payload.sid)) {
    throw new HttpError(401, 'Invalid access token');
  }
  const session = await prisma.refreshToken.findUnique({
    where: { id: payload.sid },
    include: { user: { include: userWithRolesInclude } }
  });
  if (!session || session.userId !== payload.sub || session.revokedAt || session.expiresAt <= new Date()) {
    throw new HttpError(401, 'Access session is expired or revoked');
  }
  if (session.user.status !== 'ACTIVE') {
    throw new HttpError(403, 'User account is not active');
  }
  assertSessionMfa(session, options);
  return { user: serializeUser(session.user), payload, sessionId: session.id };
}

module.exports = { authenticateAccessToken, withUserAuthLock };
