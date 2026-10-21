const { sanitizeValue } = require('./audit-log-redaction');

function serializeActor(actor) {
  if (!actor) {
    return null;
  }

  return {
    id: actor.id,
    name: actor.name,
    email: actor.email,
    verificationStatus: actor.verificationStatus
  };
}

function serializeAuditLog(auditLog) {
  return {
    id: auditLog.id,
    actorId: auditLog.actorId,
    actorRole: auditLog.actorRole,
    action: auditLog.action,
    entityType: auditLog.entityType,
    entityId: auditLog.entityId,
    statusCode: auditLog.statusCode,
    ipAddress: auditLog.ipAddress,
    userAgent: auditLog.userAgent,
    metadata: sanitizeValue(auditLog.metadata),
    createdAt: auditLog.createdAt,
    actor: serializeActor(auditLog.actor)
  };
}

const auditLogInclude = {
  actor: {
    select: {
      id: true,
      name: true,
      email: true,
      verificationStatus: true
    }
  }
};

module.exports = {
  auditLogInclude,
  serializeAuditLog
};
