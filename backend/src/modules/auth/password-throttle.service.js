const bcrypt = require('bcrypt');
const HttpError = require('../../utils/http-error');

const FAILURE_LIMIT = 5;
const WINDOW_MS = 15 * 60 * 1000;
const BLOCK_MS = 15 * 60 * 1000;
// Public dummy hash, not an account credential; rejected/unknown accounts still incur bcrypt work.
const DUMMY_PASSWORD_HASH = '$2b$12$nVSqzck5oA6WlFUZs7K8tu5fNk8hEwvmvXHZfKoDUppeGhlT962rm';
const invalidPassword = () => new HttpError(401, 'Invalid email or password');

async function rejectUnknownPassword(password) {
  await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
  return invalidPassword();
}

async function clearFailures(tx, userId) {
  await tx.userPasswordThrottle.deleteMany({ where: { userId } });
}

// Call only inside withUserAuthLock. Return failures so their counters commit before callers throw.
async function verifyPassword(tx, user, password) {
  const state = await tx.userPasswordThrottle.findUnique({ where: { userId: user.id } });
  const now = new Date();
  if (state?.blockedUntil && state.blockedUntil > now) {
    return rejectUnknownPassword(password);
  }
  if (await bcrypt.compare(password, user.passwordHash)) {
    if (state) await clearFailures(tx, user.id);
    return null;
  }

  const withinWindow =
    state && !state.blockedUntil && now.getTime() - state.windowStartedAt.getTime() < WINDOW_MS;
  const failedAttempts = withinWindow ? Math.min(state.failedAttempts + 1, FAILURE_LIMIT) : 1;
  const data = {
    failedAttempts,
    windowStartedAt: withinWindow ? state.windowStartedAt : now,
    blockedUntil: failedAttempts >= FAILURE_LIMIT ? new Date(now.getTime() + BLOCK_MS) : null
  };
  await tx.userPasswordThrottle.upsert({
    where: { userId: user.id },
    create: { userId: user.id, ...data },
    update: data
  });
  if (failedAttempts >= FAILURE_LIMIT) {
    await tx.auditLog.create({
      data: {
        actorId: null,
        action: 'AUTH_PASSWORD_COOLDOWN_STARTED',
        entityType: 'USER',
        entityId: user.id,
        statusCode: 401,
        metadata: { failureLimit: FAILURE_LIMIT, cooldownSeconds: BLOCK_MS / 1000 }
      }
    });
  }
  return invalidPassword();
}

module.exports = { verifyPassword, rejectUnknownPassword, clearFailures, FAILURE_LIMIT, WINDOW_MS, BLOCK_MS };
