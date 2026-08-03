const http = require('http');
const { Server } = require('socket.io');

const { verifyAccessToken } = require('../modules/auth/token.service');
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
  io = new Server(server, {
    cors: {
      origin: '*'
    }
  });

  io.use((socket, next) => {
    try {
      const token = getHandshakeToken(socket);

      if (!token) {
        return next(new Error('Access token is required'));
      }

      const payload = verifyAccessToken(token);
      socket.data.userId = payload.sub;
      socket.data.roles = payload.roles || [];

      return next();
    } catch (error) {
      return next(new Error('Invalid or expired access token'));
    }
  });

  io.on('connection', (socket) => {
    socket.join(userRoom(socket.data.userId));
    socket.emit('notifications:ready', {
      userId: socket.data.userId
    });
  });

  return io;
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

module.exports = {
  closeRealtime,
  createHttpServer,
  emitAllNotificationsRead,
  emitNotificationCreated,
  emitNotificationRead,
  initializeRealtime
};
