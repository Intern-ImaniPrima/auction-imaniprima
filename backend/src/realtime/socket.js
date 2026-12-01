const http = require('http');
const { Server } = require('socket.io');

const env = require('../config/env');
const { createOriginPolicy } = require('../config/security-policy');
const { authenticateAccessToken } = require('../modules/auth/auth-session.service');
const { serializeNotification } = require('../modules/notifications/notification.serializer');

let io = null;
const sessionSockets = new Map();
const userSockets = new Map();
const sessionRevalidators = new Map();

function userRoom(userId) {
  return `user:${userId}`;
}

function getHandshakeToken(socket) {
  const authToken = socket.handshake.auth?.token;

  if (authToken) {
    return authToken;
  }

  const authorization = socket.handshake.headers.authorization;
  if (!authorization) {
    return null;
  }

  const [scheme, token] = authorization.split(' ');
  return scheme === 'Bearer' ? token : null;
}

function resolveSocketLimit(configured, fallback) {
  const value = Number(configured);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

function addTrackedSocket(map, key, socket) {
  let set = map.get(key);
  if (!set) {
    set = new Set();
    map.set(key, set);
  }
  set.add(socket);
}

function removeTrackedSocket(map, key, socket) {
  const set = map.get(key);
  if (!set) return 0;
  set.delete(socket);
  if (set.size === 0) {
    map.delete(key);
    return 0;
  }
  return set.size;
}

function clearSessionRevalidator(sessionId) {
  const entry = sessionRevalidators.get(sessionId);
  if (!entry) return;
  clearInterval(entry.timer);
  sessionRevalidators.delete(sessionId);
}

function ensureSessionRevalidator(sessionId) {
  if (!sessionId || sessionRevalidators.has(sessionId)) {
    return;
  }

  const entry = { checking: false, timer: null };
  entry.timer = setInterval(async () => {
    if (entry.checking) return;
    const sockets = sessionSockets.get(sessionId);
    if (!sockets || sockets.size === 0) {
      clearSessionRevalidator(sessionId);
      return;
    }

    const [representative] = sockets;
    if (!representative) {
      clearSessionRevalidator(sessionId);
      return;
    }

    entry.checking = true;
    try {
      await authenticateAccessToken(getHandshakeToken(representative));
    } catch {
      for (const activeSocket of [...sockets]) {
        activeSocket.disconnect(true);
      }
      disconnectSession(sessionId);
    } finally {
      entry.checking = false;
    }
  }, 30_000);
  entry.timer.unref?.();
  sessionRevalidators.set(sessionId, entry);
}

function resetTrackingState() {
  for (const sessionId of [...sessionRevalidators.keys()]) {
    clearSessionRevalidator(sessionId);
  }
  sessionSockets.clear();
  userSockets.clear();
}

function createHttpServer(app) {
  return http.createServer(app);
}

function initializeRealtime(server) {
  resetTrackingState();
  const policy = createOriginPolicy(env);
  io = new Server(server, {
    cors: {
      origin: policy.corsOrigin
    },
    allowRequest: (req, callback) => callback(null, policy.isAllowed(req.headers.origin)),
    maxHttpBufferSize: 64 * 1024
  });

  io.use(async (socket, next) => {
    try {
      const token = getHandshakeToken(socket);

      if (!token) {
        return next(new Error('Access token is required'));
      }

      const { user, payload, sessionId } = await authenticateAccessToken(token);
      const maxPerSession = resolveSocketLimit(env.socketMaxPerSession, 5);
      const maxPerUser = resolveSocketLimit(env.socketMaxPerUser, 10);

      if (sessionId && (sessionSockets.get(sessionId)?.size || 0) >= maxPerSession) {
        return next(new Error('Too many active realtime connections'));
      }

      if ((userSockets.get(user.id)?.size || 0) >= maxPerUser) {
        return next(new Error('Too many active realtime connections'));
      }

      socket.data.userId = user.id;
      socket.data.roles = user.roles;
      socket.data.sessionId = sessionId;
      socket.data.expiresAt = payload.exp * 1000;

      if (sessionId) {
        addTrackedSocket(sessionSockets, sessionId, socket);
      }
      addTrackedSocket(userSockets, user.id, socket);

      return next();
    } catch {
      return next(new Error('Invalid or expired access token'));
    }
  });

  io.on('connection', (socket) => {
    const { userId, sessionId } = socket.data;
    if (sessionId) {
      ensureSessionRevalidator(sessionId);
    }

    const expiry = setTimeout(() => socket.disconnect(true), Math.max(0, socket.data.expiresAt - Date.now()));
    expiry.unref?.();

    socket.on('disconnect', () => {
      clearTimeout(expiry);
      if (sessionId) {
        const remainingForSession = removeTrackedSocket(sessionSockets, sessionId, socket);
        if (remainingForSession === 0) {
          clearSessionRevalidator(sessionId);
        }
      }
      if (userId) {
        removeTrackedSocket(userSockets, userId, socket);
      }
    });

    socket.join(userRoom(userId));
    socket.emit('notifications:ready', {
      userId
    });
  });

  return io;
}

function disconnectSession(sessionId) {
  clearSessionRevalidator(sessionId);
  for (const socket of io?.sockets.sockets.values() || []) {
    if (socket.data.sessionId === sessionId) socket.disconnect(true);
  }
}

function disconnectUser(userId) {
  io?.in(userRoom(userId)).disconnectSockets(true);
}

async function closeRealtime() {
  resetTrackingState();
  if (!io) {
    return;
  }

  const activeServer = io;
  io = null;

  await activeServer.close();
}

function emitNotificationCreated(notification) {
  if (!io || !notification?.userId) {
    return false;
  }

  io.to(userRoom(notification.userId)).emit('notifications:new', serializeNotification(notification));
  return true;
}

function emitNotificationRead(notification) {
  if (!io || !notification?.userId) {
    return;
  }

  io.to(userRoom(notification.userId)).emit('notifications:read', serializeNotification(notification));
}

function emitAllNotificationsRead(userId, payload) {
  if (!io || !userId) {
    return;
  }

  io.to(userRoom(userId)).emit('notifications:read-all', payload);
}

function emitChatChanged(conversation, reason) {
  // Invalidation only: private text is fetched through the freshly authenticated API.
  if (!io) return;
  io.to(userRoom(conversation.buyerId)).to(userRoom(conversation.sellerId)).emit('chat:changed', {
    conversationId: conversation.id,
    reason
  });
}

module.exports = {
  closeRealtime,
  emitChatChanged,
  disconnectSession,
  disconnectUser,
  createHttpServer,
  emitAllNotificationsRead,
  emitNotificationCreated,
  emitNotificationRead,
  initializeRealtime
};
