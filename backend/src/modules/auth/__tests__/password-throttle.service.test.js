jest.mock('bcrypt', () => ({ compare: jest.fn() }));
const bcrypt = require('bcrypt');
const throttle = require('../password-throttle.service');
const { serializeUser } = require('../auth.serializer');

const user = { id: 'password-throttle-test-user', passwordHash: 'real-password-hash' };
let tx;
let state;

describe('Persistent password verification throttle', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-10-07T04:00:00Z'));
    state = null;
    tx = {
      userPasswordThrottle: {
        findUnique: jest.fn(async () => state),
        upsert: jest.fn(async ({ create, update }) => {
          state = state ? { ...state, ...update } : create;
          return state;
        }),
        deleteMany: jest.fn(async () => {
          state = null;
          return { count: 1 };
        })
      },
      auditLog: { create: jest.fn(async () => ({})) }
    };
    bcrypt.compare.mockReset().mockResolvedValue(false);
  });
  afterEach(() => jest.useRealTimers());

  it('counts failures and starts a fifteen-minute cooldown on the fifth failure', async () => {
    for (let attempt = 1; attempt <= 5; attempt++) {
      const error = await throttle.verifyPassword(tx, user, 'incorrect');
      expect(error).toMatchObject({ statusCode: 401, message: 'Invalid email or password' });
      expect(state.failedAttempts).toBe(attempt);
    }
    expect(state.blockedUntil).toEqual(new Date(Date.now() + throttle.BLOCK_MS));
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    const audit = tx.auditLog.create.mock.calls[0][0].data;
    expect(audit.actorId).toBeNull();
    expect(audit.entityId).toBe(user.id);
    expect(JSON.stringify(audit)).not.toContain('incorrect');
  });
  it('does not verify the real hash or extend cooldown during a block', async () => {
    state = {
      failedAttempts: 5,
      windowStartedAt: new Date(),
      blockedUntil: new Date(Date.now() + throttle.BLOCK_MS)
    };
    const original = { ...state };
    bcrypt.compare.mockResolvedValue(true);
    expect(await throttle.verifyPassword(tx, user, 'correct')).toMatchObject({ statusCode: 401 });
    expect(bcrypt.compare).toHaveBeenCalledWith('correct', expect.stringMatching(/^\$2b\$12\$/));
    expect(bcrypt.compare).not.toHaveBeenCalledWith('correct', user.passwordHash);
    expect(tx.userPasswordThrottle.upsert).not.toHaveBeenCalled();
    expect(tx.userPasswordThrottle.deleteMany).not.toHaveBeenCalled();
    expect(state).toEqual(original);
  });
  it('resets stale observation windows instead of accumulating failures forever', async () => {
    state = {
      failedAttempts: 4,
      windowStartedAt: new Date(Date.now() - throttle.WINDOW_MS),
      blockedUntil: null
    };
    await throttle.verifyPassword(tx, user, 'incorrect');
    expect(state.failedAttempts).toBe(1);
    expect(state.windowStartedAt).toEqual(new Date());
    expect(state.blockedUntil).toBeNull();
  });
  it('keeps failures within the observation window', async () => {
    state = { failedAttempts: 3, windowStartedAt: new Date(Date.now() - 1000), blockedUntil: null };
    const start = state.windowStartedAt;
    await throttle.verifyPassword(tx, user, 'incorrect');
    expect(state.failedAttempts).toBe(4);
    expect(state.windowStartedAt).toEqual(start);
  });
  it('starts a new window after cooldown expires, including its exact boundary', async () => {
    state = { failedAttempts: 5, windowStartedAt: new Date(), blockedUntil: new Date() };
    await throttle.verifyPassword(tx, user, 'incorrect');
    expect(state.failedAttempts).toBe(1);
    expect(state.blockedUntil).toBeNull();
  });
  it('clears previous failures after a correct password', async () => {
    state = { failedAttempts: 4, windowStartedAt: new Date(), blockedUntil: null };
    bcrypt.compare.mockResolvedValue(true);
    expect(await throttle.verifyPassword(tx, user, 'correct')).toBeNull();
    expect(tx.userPasswordThrottle.deleteMany).toHaveBeenCalledWith({ where: { userId: user.id } });
    expect(state).toBeNull();
  });
  it('does not create state for successful first-time verification', async () => {
    bcrypt.compare.mockResolvedValue(true);
    expect(await throttle.verifyPassword(tx, user, 'correct')).toBeNull();
    expect(tx.userPasswordThrottle.upsert).not.toHaveBeenCalled();
    expect(tx.userPasswordThrottle.deleteMany).not.toHaveBeenCalled();
  });
  it('uses the same public rejection for unknown users, even if the dummy hash matches', async () => {
    bcrypt.compare.mockResolvedValue(true);
    expect(await throttle.rejectUnknownPassword('dummy-value')).toMatchObject({
      statusCode: 401,
      message: 'Invalid email or password'
    });
    expect(bcrypt.compare).toHaveBeenCalledWith('dummy-value', expect.stringMatching(/^\$2b\$12\$/));
    expect(tx.userPasswordThrottle.upsert).not.toHaveBeenCalled();
  });
  it('fails closed when the database cannot persist a failure', async () => {
    tx.userPasswordThrottle.upsert.mockRejectedValue(new Error('database unavailable'));
    await expect(throttle.verifyPassword(tx, user, 'incorrect')).rejects.toThrow('database unavailable');
  });
  it('does not expose internal throttle state through the user serializer', () => {
    expect(
      serializeUser({ ...user, passwordThrottle: { failedAttempts: 5, blockedUntil: new Date() } })
    ).not.toHaveProperty('passwordThrottle');
  });
});
