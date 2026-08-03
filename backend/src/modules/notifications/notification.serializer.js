function serializeNotification(notification) {
  return {
    id: notification.id,
    userId: notification.userId,
    type: notification.type,
    title: notification.title,
    message: notification.message,
    referenceType: notification.referenceType,
    referenceId: notification.referenceId,
    readAt: notification.readAt,
    createdAt: notification.createdAt,
    user: notification.user
      ? {
          id: notification.user.id,
          name: notification.user.name,
          email: notification.user.email,
          verificationStatus: notification.user.verificationStatus
        }
      : null
  };
}

module.exports = {
  serializeNotification
};
