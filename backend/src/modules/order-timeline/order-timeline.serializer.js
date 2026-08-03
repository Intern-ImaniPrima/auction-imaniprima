function serializeActor(actor) {
  if (!actor) {
    return null;
  }

  return {
    id: actor.id,
    name: actor.name,
    email: actor.email
  };
}

function serializeOrderTimelineEvent(event) {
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
    actor: serializeActor(event.actor)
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
