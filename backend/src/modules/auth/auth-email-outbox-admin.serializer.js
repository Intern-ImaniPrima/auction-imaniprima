function maskEmail(email) {
  if (typeof email !== 'string') {
    return '***';
  }

  const separatorIndex = email.lastIndexOf('@');
  if (separatorIndex <= 0 || separatorIndex === email.length - 1) {
    return '***';
  }

  const localPart = email.slice(0, separatorIndex);
  const domain = email.slice(separatorIndex + 1);
  const visiblePrefix = localPart.slice(0, Math.min(2, localPart.length));

  return `${visiblePrefix}***@${domain}`;
}

const authEmailOutboxAdminSelect = {
  id: true,
  userId: true,
  purpose: true,
  status: true,
  recipientEmail: true,
  recipientName: true,
  expiresAt: true,
  attemptCount: true,
  availableAt: true,
  lockedAt: true,
  sentAt: true,
  messageId: true,
  lastError: true,
  createdAt: true,
  updatedAt: true,
  user: {
    select: {
      id: true,
      name: true,
      status: true,
      emailVerifiedAt: true,
      verificationStatus: true
    }
  }
};

function serializeAuthEmailOutboxEvent(event) {
  return {
    id: event.id,
    userId: event.userId,
    purpose: event.purpose,
    status: event.status,
    recipient: {
      name: event.recipientName,
      emailMasked: maskEmail(event.recipientEmail)
    },
    expiresAt: event.expiresAt,
    attemptCount: event.attemptCount,
    availableAt: event.availableAt,
    lockedAt: event.lockedAt,
    sentAt: event.sentAt,
    messageId: event.messageId,
    lastError: event.lastError,
    createdAt: event.createdAt,
    updatedAt: event.updatedAt,
    user: event.user
      ? {
          id: event.user.id,
          name: event.user.name,
          status: event.user.status,
          emailVerifiedAt: event.user.emailVerifiedAt,
          verificationStatus: event.user.verificationStatus
        }
      : null
  };
}

module.exports = {
  authEmailOutboxAdminSelect,
  maskEmail,
  serializeAuthEmailOutboxEvent
};
