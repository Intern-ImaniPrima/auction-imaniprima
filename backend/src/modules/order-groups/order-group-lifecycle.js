const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const { ORDER_STATUSES } = require('../../constants/orders');
const { ORDER_TIMELINE_EVENT_TYPES } = require('../../constants/order-timeline');
const { PAYMENT_TARGET_TYPES } = require('../../constants/payments');
const HttpError = require('../../utils/http-error');
const { Prisma } = require('@prisma/client');
const auditLogService = require('../audit-logs/audit-log.service');
const { releaseAvailability } = require('../availabilities/availability-release.service');
const notificationService = require('../notifications/notification.service');
const orderTimelineService = require('../order-timeline/order-timeline.service');

const ORDER_GROUP_REFERENCE = 'ORDER_GROUP';

async function lockOrderGroup(tx, groupId) {
  await tx.$queryRaw`SELECT "id" FROM "order_groups" WHERE "id" = CAST(${groupId} AS uuid) FOR UPDATE`;
  const group = await tx.orderGroup.findUnique({
    where: { id: groupId },
    include: { orders: { orderBy: { id: 'asc' } } }
  });
  if (!group) throw new HttpError(404, 'Kelompok pesanan tidak ditemukan.');
  return group;
}

// Cancelling or expiring any part of an unpaid multi-Seller award cancels the whole group, so the
// Buyer is never left with half of the requested units. Returns false when the group was no
// longer waiting for payment (already paid, cancelled or expired by a concurrent request).
async function cancelOrderGroup(
  tx,
  groupId,
  { actorId = null, actorRole = null, reason, note = null, now = new Date() }
) {
  const group = await lockOrderGroup(tx, groupId);
  if (group.status !== ORDER_STATUSES.PENDING_PAYMENT) return false;
  if (reason === 'PAYMENT_EXPIRED' && group.paymentExpiresAt > now) return false;

  const availabilityIds = [...new Set(group.orders.map((order) => order.availabilityId).filter(Boolean))];
  if (availabilityIds.length) {
    // Match allocation's asset-id ordering before updating any child or releasing any hold.
    await tx.$queryRaw`
      SELECT a.id FROM assets a
      WHERE a.id IN (
        SELECT v.asset_id FROM asset_availabilities v
        WHERE v.id IN (${Prisma.join(availabilityIds.map((id) => Prisma.sql`CAST(${id} AS uuid)`))})
      ) ORDER BY a.id FOR UPDATE
    `;
  }

  await tx.orderGroup.update({
    where: { id: group.id },
    data: { status: ORDER_STATUSES.CANCELLED, cancelledAt: now }
  });

  const expired = reason === 'PAYMENT_EXPIRED';
  const message = expired
    ? 'Alokasi beberapa Seller dibatalkan otomatis karena batas waktu pembayaran berakhir.'
    : `Alokasi beberapa Seller dibatalkan sebelum pembayaran.${note ? ` Alasan: ${note}` : ''}`;
  const released = [];
  for (const order of group.orders) {
    const updated = await tx.order.updateMany({
      where: { id: order.id, status: ORDER_STATUSES.PENDING_PAYMENT },
      data: { status: ORDER_STATUSES.CANCELLED, cancelledAt: now }
    });
    if (updated.count !== 1) {
      throw new HttpError(409, 'Salah satu pesanan dalam kelompok sudah berubah. Muat ulang halaman.');
    }
    if (order.availabilityId) {
      const release = await releaseAvailability(tx, order.availabilityId);
      if (release.count !== 1) throw new HttpError(409, 'Jadwal Seller tidak dapat dilepas. Coba kembali.');
      released.push(order.availabilityId);
    }
    await orderTimelineService.recordStatusChanged(tx, {
      targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      targetId: order.id,
      actorId,
      eventType: ORDER_TIMELINE_EVENT_TYPES.CANCELLED,
      fromStatus: ORDER_STATUSES.PENDING_PAYMENT,
      toStatus: ORDER_STATUSES.CANCELLED,
      occurredAt: now,
      title: expired ? 'Batas pembayaran berakhir' : 'Pesanan kelompok dibatalkan',
      message,
      metadata: { reason, orderGroupId: group.id, availabilityReleased: Boolean(order.availabilityId) }
    });
  }

  await notificationService.createManyForUsers(tx, [
    {
      userId: group.buyerId,
      type: NOTIFICATION_TYPES.ORDER_CANCELLED,
      title: expired ? 'Alokasi kedaluwarsa' : 'Alokasi dibatalkan',
      message,
      referenceType: ORDER_GROUP_REFERENCE,
      referenceId: group.id
    },
    ...group.orders.map((order) => ({
      userId: order.vendorId,
      type: NOTIFICATION_TYPES.ORDER_CANCELLED,
      title: expired ? 'Pesanan kedaluwarsa' : 'Pesanan dibatalkan',
      message: expired
        ? 'Buyer tidak menyelesaikan pembayaran tepat waktu. Jadwal unit Anda dilepas.'
        : 'Buyer membatalkan alokasi sebelum pembayaran. Jadwal unit Anda dilepas.',
      referenceType: order.orderType,
      referenceId: order.id
    }))
  ]);

  await auditLogService.create(
    {
      actorId,
      actorRole: actorRole || (actorId ? null : 'SYSTEM'),
      action: expired ? 'ORDER_GROUP_PAYMENT_EXPIRED' : 'ORDER_GROUP_CANCELLED',
      entityType: 'OrderGroup',
      entityId: group.id,
      statusCode: 200,
      metadata: {
        reason,
        note,
        orderIds: group.orders.map((order) => order.id),
        releasedAvailabilityIds: released
      }
    },
    tx
  );
  return true;
}

module.exports = { ORDER_GROUP_REFERENCE, cancelOrderGroup, lockOrderGroup };
