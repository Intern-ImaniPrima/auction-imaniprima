const http = require('http');
const { Server } = require('socket.io');

const env = require('../config/env');
const { createOriginPolicy } = require('../config/security-policy');
const { authenticateAccessToken } = require('../modules/auth/auth-session.service');
const { serializeNotification } = require('../modules/notifications/notification.serializer');

let io = null;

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

function createHttpServer(app) {
  return http.createServer(app);
}

function initializeRealtime(server) {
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
      socket.data.userId = user.id;
      socket.data.roles = user.roles;
      socket.data.sessionId = sessionId;
      socket.data.expiresAt = payload.exp * 1000;

      return next();
    } catch {
      return next(new Error('Invalid or expired access token'));
    }
  });

  io.on('connection', (socket) => {
    const expiry = setTimeout(() => socket.disconnect(true), Math.max(0, socket.data.expiresAt - Date.now()));
    expiry.unref?.();
    let checking = false;
    const sessionCheck = setInterval(async () => {
      if (checking) return;
      checking = true;
      try {
        await authenticateAccessToken(getHandshakeToken(socket));
      } catch {
        socket.disconnect(true);
      } finally {
        checking = false;
      }
    }, 30_000);
    sessionCheck.unref?.();
    socket.on('disconnect', () => {
      clearTimeout(expiry);
      clearInterval(sessionCheck);
    });
    socket.join(userRoom(socket.data.userId));
    socket.emit('notifications:ready', {
      userId: socket.data.userId
    });
  });

  return io;
}

function disconnectSession(sessionId) {
  for (const socket of io?.sockets.sockets.values() || []) {
    if (socket.data.sessionId === sessionId) socket.disconnect(true);
  }
}

function disconnectUser(userId) {
  io?.in(userRoom(userId)).disconnectSockets(true);
}

async function closeRealtime() {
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
