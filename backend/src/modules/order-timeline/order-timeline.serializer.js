const { canViewPrivateData } = require('../../utils/authorization');

function serializeActor(actor, auth = null) {
  if (!actor) {
    return null;
  }

  return {
    id: actor.id,
    name: actor.name,
    email: auth && canViewPrivateData(auth, actor.id) ? actor.email : null
  };
}

function serializeOrderTimelineEvent(event, auth = null) {
  return {
    id: event.id,
    targetType: event.targetType,
    orderId: event.orderId,
    rentalOrderId: event.rentalOrderId,
    actorId: event.actorId,
    eventType: event.eventType,
    fromStatus: event.fromStatus,
    toStatus: event.toStatus,
    title: event.title,
    message: event.message,
    metadata: event.metadata || null,
    occurredAt: event.occurredAt,
    createdAt: event.createdAt,
    actor: serializeActor(event.actor, auth)
  };
}

const timelineInclude = {
  orderBy: {
    occurredAt: 'asc'
  },
  include: {
    actor: {
      select: {
        id: true,
        name: true,
        email: true
      }
    }
  }
};

module.exports = {
  serializeOrderTimelineEvent,
  timelineInclude
};
