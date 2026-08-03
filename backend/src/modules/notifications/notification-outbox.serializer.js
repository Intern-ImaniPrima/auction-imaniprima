const { serializeNotification } = require('./notification.serializer');

const notificationOutboxInclude = {
  notification: {
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          verificationStatus: true
        }
      }
    }
  }
};

function serializeNotificationOutboxEvent(event) {
  return {
    id: event.id,
    notificationId: event.notificationId,
    status: event.status,
    attemptCount: event.attemptCount,
    availableAt: event.availableAt,
    lockedAt: event.lockedAt,
    publishedAt: event.publishedAt,
    lastError: event.lastError,
    createdAt: event.createdAt,
    updatedAt: event.updatedAt,
    notification: event.notification ? serializeNotification(event.notification) : null
  };
}

module.exports = {
  notificationOutboxInclude,
  serializeNotificationOutboxEvent
};
