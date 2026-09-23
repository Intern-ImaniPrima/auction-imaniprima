const { ORDER_TIMELINE_EVENT_TYPES } = require('../../constants/order-timeline');
const { PAYMENT_TARGET_TYPES } = require('../../constants/payments');

function buildTimelineData(payload) {
  return {
    targetType: payload.targetType,
    orderId: payload.targetType === PAYMENT_TARGET_TYPES.AUCTION_ORDER ? payload.targetId : null,
    rentalOrderId: payload.targetType === PAYMENT_TARGET_TYPES.RENTAL_ORDER ? payload.targetId : null,
    actorId: payload.actorId || null,
    eventType: payload.eventType,
    fromStatus: payload.fromStatus || null,
    toStatus: payload.toStatus || null,
    title: payload.title,
    message: payload.message,
    metadata: payload.metadata || null,
    occurredAt: payload.occurredAt || new Date()
  };
}

async function createEvent(client, payload) {
  return client.orderTimelineEvent.create({
    data: buildTimelineData(payload)
  });
}

async function recordCreated(client, payload) {
  return createEvent(client, {
    ...payload,
    eventType: ORDER_TIMELINE_EVENT_TYPES.CREATED,
    fromStatus: null,
    toStatus: payload.toStatus,
    title: payload.title || 'Order dibuat',
    message: payload.message || 'Order dibuat dan menunggu pembayaran.'
  });
}

async function recordPaymentSucceeded(client, payload) {
  return createEvent(client, {
    ...payload,
    eventType: ORDER_TIMELINE_EVENT_TYPES.PAYMENT_SUCCEEDED,
    title: payload.title || 'Pembayaran berhasil',
    message: payload.message || 'Pembayaran simulasi berhasil dan order dikonfirmasi.'
  });
}

async function recordStatusChanged(client, payload) {
  return createEvent(client, {
    ...payload,
    eventType: payload.eventType || ORDER_TIMELINE_EVENT_TYPES.STATUS_CHANGED,
    title: payload.title || 'Status order berubah',
    message:
      payload.message ||
      `Status order berubah dari ${payload.fromStatus || '-'} ke ${payload.toStatus || '-'}.`
  });
}

module.exports = {
  createEvent,
  recordCreated,
  recordPaymentSucceeded,
  recordStatusChanged
};
