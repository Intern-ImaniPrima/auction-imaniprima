jest.mock('socket.io', () => ({ Server: jest.fn() }));
jest.mock('../../modules/auth/auth-session.service', () => ({ authenticateAccessToken: jest.fn() }));
const { Server } = require('socket.io');
const { authenticateAccessToken } = require('../../modules/auth/auth-session.service');
const env = require('../../config/env');
const { initializeRealtime, disconnectSession, disconnectUser, closeRealtime } = require('../socket');

describe('Realtime security boundaries', () => {
  let middleware;
  let connection;
  let server;
  let socket;
  beforeEach(() => {
    jest.useFakeTimers();
    server = {
      use: jest.fn((fn) => {
        middleware = fn;
      }),
      on: jest.fn((event, fn) => {
        connection = fn;
      }),
      sockets: { sockets: new Map() },
      in: jest.fn().mockReturnValue({ disconnectSockets: jest.fn() }),
      close: jest.fn().mockResolvedValue()
    };
    Server.mockImplementation(() => server);
    socket = {
      handshake: { auth: { token: 'access' }, headers: {} },
      data: {},
      join: jest.fn(),
      emit: jest.fn(),
      on: jest.fn(),
      disconnect: jest.fn()
    };
    authenticateAccessToken.mockReset().mockResolvedValue({
      user: { id: 'buyer', roles: ['BUYER'] },
      payload: { exp: Math.floor(Date.now() / 1000) + 60 },
      sessionId: 'session'
    });
    initializeRealtime({});
  });
  afterEach(async () => {
    await closeRealtime();
    jest.clearAllTimers();
    jest.useRealTimers();
  });
  it('rejects hostile origins at the WebSocket handshake, not only CORS', () => {
    const options = Server.mock.calls.at(-1)[1];
    const callback = jest.fn();
    options.allowRequest({ headers: { origin: 'https://attacker.test' } }, callback);
    expect(callback).toHaveBeenLastCalledWith(null, false);
    options.allowRequest({ headers: { origin: new URL(env.frontendBaseUrl).origin } }, callback);
    expect(callback).toHaveBeenLastCalledWith(null, true);
    expect(options.maxHttpBufferSize).toBe(65536);
  });
  it('uses database roles and joins only the authenticated user room', async () => {
    const next = jest.fn();
    await middleware(socket, next);
    expect(next).toHaveBeenCalledWith();
    connection(socket);
    expect(socket.data.roles).toEqual(['BUYER']);
    expect(socket.join).toHaveBeenCalledWith('user:buyer');
  });
  it('rejects missing, disabled or revoked sessions', async () => {
    const next = jest.fn();
    socket.handshake.auth = {};
    await middleware(socket, next);
    expect(authenticateAccessToken).not.toHaveBeenCalled();
    expect(next.mock.calls[0][0]).toBeInstanceOf(Error);
    socket.handshake.auth = { token: 'access' };
    authenticateAccessToken.mockRejectedValue(new Error('Database session revoked'));
    await middleware(socket, next);
    expect(next.mock.calls[1][0].message).toBe('Invalid or expired access token');
  });
  it('disconnects on expiry and periodically rechecks account/session status', async () => {
    await middleware(socket, jest.fn());
    connection(socket);
    authenticateAccessToken.mockRejectedValue(new Error('Suspended'));
    await jest.advanceTimersByTimeAsync(30_000);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    socket.disconnect.mockClear();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });
  it('enforces per-session socket budget and releases capacity on disconnect (SEC-09)', async () => {
    const makeSocket = () => {
      const handlers = {};
      return {
        handshake: { auth: { token: 'access' }, headers: {} },
        data: {},
        join: jest.fn(),
        emit: jest.fn(),
        on: jest.fn((event, fn) => {
          handlers[event] = fn;
        }),
        triggerDisconnect: () => handlers.disconnect?.(),
        disconnect: jest.fn()
      };
    };

    const opened = [];
    for (let index = 0; index < 5; index += 1) {
      const s = makeSocket();
      const next = jest.fn();
      await middleware(s, next);
      expect(next).toHaveBeenCalledWith();
      connection(s);
      opened.push(s);
    }

    const sixth = makeSocket();
    const sixthNext = jest.fn();
    await middleware(sixth, sixthNext);
    expect(sixthNext.mock.calls[0][0]).toBeInstanceOf(Error);
    expect(sixthNext.mock.calls[0][0].message).toMatch(/too many active realtime connections/i);

    opened[0].triggerDisconnect();
    const retryNext = jest.fn();
    await middleware(makeSocket(), retryNext);
    expect(retryNext).toHaveBeenCalledWith();
  });
  it('targets only the revoked session or user when forcibly disconnecting', async () => {
    await middleware(socket, jest.fn());
    server.sockets.sockets.set('one', socket);
    disconnectSession('unrelated');
    expect(socket.disconnect).not.toHaveBeenCalled();
    disconnectSession('session');
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    disconnectUser('buyer');
    expect(server.in).toHaveBeenCalledWith('user:buyer');
    expect(server.in().disconnectSockets).toHaveBeenCalledWith(true);
  });
});
