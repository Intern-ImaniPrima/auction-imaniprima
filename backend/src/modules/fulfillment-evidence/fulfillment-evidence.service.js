const env = require('../../config/env');
const prisma = require('../../config/prisma');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const { ORDER_TIMELINE_EVENT_TYPES } = require('../../constants/order-timeline');
const { PAYMENT_TARGET_TYPES } = require('../../constants/payments');
const {
  createStoredFileDownload,
  deleteStoredFile,
  normalizeOriginalName,
  saveFulfillmentEvidence
} = require('../../utils/file-storage');
const HttpError = require('../../utils/http-error');
const logger = require('../../utils/logger');
const { isAdmin } = require('../../utils/authorization');
const notificationService = require('../notifications/notification.service');
const orderTimelineService = require('../order-timeline/order-timeline.service');
const { serializeFulfillmentEvidence } = require('./fulfillment-evidence.serializer');

const TARGET_CONFIG = Object.freeze({
  [PAYMENT_TARGET_TYPES.AUCTION_ORDER]: Object.freeze({
    model: 'order',
    relationField: 'orderId',
    label: 'Auction order'
  }),
  [PAYMENT_TARGET_TYPES.RENTAL_ORDER]: Object.freeze({
    model: 'rentalOrder',
    relationField: 'rentalOrderId',
    label: 'Rental order'
  })
});

function targetConfig(targetType) {
  const config = TARGET_CONFIG[targetType];

  if (!config) {
    throw new TypeError(`Unsupported fulfillment evidence target type: ${targetType}`);
  }

  return config;
}

function resolveEvidenceLimit() {
  if (
    !Number.isInteger(env.fulfillmentEvidenceMaxFiles) ||
    env.fulfillmentEvidenceMaxFiles < 1 ||
    env.fulfillmentEvidenceMaxFiles > 20
  ) {
    throw new TypeError('FULFILLMENT_EVIDENCE_MAX_FILES must be an integer between 1 and 20');
  }

  return env.fulfillmentEvidenceMaxFiles;
}

async function findTarget(client, targetType, targetId) {
  const config = targetConfig(targetType);
  return client[config.model].findUnique({
    where: { id: targetId },
    select: {
      id: true,
      buyerId: true,
      vendorId: true,
      status: true
    }
  });
}

function assertTargetExists(target, targetType) {
  if (!target) {
    throw new HttpError(404, `${targetConfig(targetType).label} not found`);
  }
}

function assertCanView(target, auth) {
  if (isAdmin(auth) || target.buyerId === auth.userId || target.vendorId === auth.userId) {
    return;
  }

  throw new HttpError(403, 'Fulfillment evidence access is not allowed');
}

function assertCanUpload(target, auth) {
  if (!isAdmin(auth) && target.vendorId !== auth.userId) {
    throw new HttpError(403, 'Only the selected seller or admin can upload fulfillment evidence');
  }

  if (!['CONFIRMED', 'COMPLETED'].includes(target.status)) {
    throw new HttpError(409, 'Bukti hanya bisa ditambahkan pada pesanan terkonfirmasi atau selesai.');
  }
}

function assertCanRemove(target, evidence, auth) {
  assertCanUpload(target, auth);
  if (target.status === 'COMPLETED') {
    throw new HttpError(409, 'Bukti layanan tidak dapat dihapus setelah pesanan selesai.');
  }

  if (!isAdmin(auth) && evidence.uploaderId !== auth.userId) {
    throw new HttpError(403, 'Only the evidence uploader or admin can remove fulfillment evidence');
  }
}

async function lockTarget(client, targetType, targetId) {
  if (targetType === PAYMENT_TARGET_TYPES.AUCTION_ORDER) {
    await client.$queryRaw`
      SELECT "id" FROM "orders"
      WHERE "id" = CAST(${targetId} AS uuid)
      FOR UPDATE
    `;
    return;
  }

  await client.$queryRaw`
    SELECT "id" FROM "rental_orders"
    WHERE "id" = CAST(${targetId} AS uuid)
    FOR UPDATE
  `;
}

function evidenceWhere(targetType, targetId) {
  const config = targetConfig(targetType);
  return { [config.relationField]: targetId };
}

function evidenceData(targetType, targetId) {
  return {
    targetType,
    orderId: targetType === PAYMENT_TARGET_TYPES.AUCTION_ORDER ? targetId : null,
    rentalOrderId: targetType === PAYMENT_TARGET_TYPES.RENTAL_ORDER ? targetId : null
  };
}

async function cleanupStoredFile(storageUrl, metadata) {
  try {
    await deleteStoredFile(storageUrl);
  } catch (error) {
    logger.warn('fulfillment_evidence_file_cleanup_failed', {
      ...metadata,
      storageUrl,
      error: logger.serializeError(error)
    });
  }
}

async function list(targetType, targetId, auth) {
  const target = await findTarget(prisma, targetType, targetId);
  assertTargetExists(target, targetType);
  assertCanView(target, auth);

  const evidence = await prisma.fulfillmentEvidence.findMany({
    where: evidenceWhere(targetType, targetId),
    orderBy: { createdAt: 'asc' },
    include: {
      uploader: {
        select: { id: true, name: true, email: true }
      }
    }
  });

  return evidence.map((item) => serializeFulfillmentEvidence(item, auth));
}

async function preflightUpload(targetType, targetId, auth) {
  const evidenceLimit = resolveEvidenceLimit();
  const initialTarget = await findTarget(prisma, targetType, targetId);
  assertTargetExists(initialTarget, targetType);
  assertCanUpload(initialTarget, auth);

  const evidenceCount = await prisma.fulfillmentEvidence.count({
    where: evidenceWhere(targetType, targetId)
  });

  if (evidenceCount >= evidenceLimit) {
    throw new HttpError(409, `An order can contain at most ${evidenceLimit} fulfillment evidence files`);
  }
}

async function upload(targetType, targetId, auth, payload, file) {
  const evidenceLimit = resolveEvidenceLimit();
  const initialTarget = await findTarget(prisma, targetType, targetId);
  assertTargetExists(initialTarget, targetType);
  assertCanUpload(initialTarget, auth);

  const storedFile = await saveFulfillmentEvidence(file);

  try {
    const evidence = await prisma.$transaction(async (tx) => {
      await lockTarget(tx, targetType, targetId);
      const target = await findTarget(tx, targetType, targetId);
      assertTargetExists(target, targetType);
      assertCanUpload(target, auth);

      const evidenceCount = await tx.fulfillmentEvidence.count({
        where: evidenceWhere(targetType, targetId)
      });

      if (evidenceCount >= evidenceLimit) {
        throw new HttpError(409, `An order can contain at most ${evidenceLimit} fulfillment evidence files`);
      }

      const created = await tx.fulfillmentEvidence.create({
        data: {
          ...evidenceData(targetType, targetId),
          uploaderId: auth.userId,
          storageUrl: storedFile.storageUrl,
          originalName: storedFile.originalName,
          mimeType: storedFile.mimetype,
          sizeBytes: storedFile.size,
          note: payload.note || null
        },
        include: {
          uploader: {
            select: { id: true, name: true, email: true }
          }
        }
      });

      await orderTimelineService.createEvent(tx, {
        targetType,
        targetId,
        actorId: auth.userId,
        eventType: ORDER_TIMELINE_EVENT_TYPES.EVIDENCE_ADDED,
        fromStatus: target.status,
        toStatus: target.status,
        title: 'Bukti pemenuhan ditambahkan',
        message: `Bukti pemenuhan ${storedFile.originalName} ditambahkan ke pesanan.`,
        metadata: {
          evidenceId: created.id,
          originalName: storedFile.originalName,
          mimeType: storedFile.mimetype,
          sizeBytes: storedFile.size,
          note: payload.note || null
        }
      });

      await notificationService.createForUser(tx, {
        userId: target.buyerId,
        type: NOTIFICATION_TYPES.FULFILLMENT_EVIDENCE_ADDED,
        title: 'Bukti layanan ditambahkan',
        message: `${storedFile.originalName} ditambahkan sebagai bukti pemenuhan pesanan.`,
        referenceType: targetType,
        referenceId: targetId
      });

      return created;
    });

    return serializeFulfillmentEvidence(evidence, auth);
  } catch (error) {
    await cleanupStoredFile(storedFile.storageUrl, {
      operation: 'UPLOAD_ROLLBACK',
      targetType,
      targetId
    });
    throw error;
  }
}

async function findEvidence(targetType, targetId, evidenceId) {
  return prisma.fulfillmentEvidence.findFirst({
    where: {
      id: evidenceId,
      ...evidenceWhere(targetType, targetId)
    },
    include: {
      uploader: {
        select: { id: true, name: true, email: true }
      }
    }
  });
}

async function getDocument(targetType, targetId, evidenceId, auth) {
  const target = await findTarget(prisma, targetType, targetId);
  assertTargetExists(target, targetType);
  assertCanView(target, auth);

  const evidence = await findEvidence(targetType, targetId, evidenceId);

  if (!evidence) {
    throw new HttpError(404, 'Fulfillment evidence not found');
  }

  const downloadName = normalizeOriginalName(evidence.originalName) || `fulfillment-evidence-${evidence.id}`;

  return createStoredFileDownload(evidence.storageUrl, {
    disposition: 'attachment',
    downloadName,
    contentType: evidence.mimeType
  });
}

async function remove(targetType, targetId, evidenceId, auth) {
  const result = await prisma.$transaction(async (tx) => {
    await lockTarget(tx, targetType, targetId);
    const target = await findTarget(tx, targetType, targetId);
    assertTargetExists(target, targetType);

    const evidence = await tx.fulfillmentEvidence.findFirst({
      where: {
        id: evidenceId,
        ...evidenceWhere(targetType, targetId)
      }
    });

    if (!evidence) {
      throw new HttpError(404, 'Fulfillment evidence not found');
    }

    assertCanRemove(target, evidence, auth);

    await tx.fulfillmentEvidence.delete({ where: { id: evidence.id } });
    await orderTimelineService.createEvent(tx, {
      targetType,
      targetId,
      actorId: auth.userId,
      eventType: ORDER_TIMELINE_EVENT_TYPES.EVIDENCE_REMOVED,
      fromStatus: target.status,
      toStatus: target.status,
      title: 'Bukti pemenuhan dihapus',
      message: `Bukti pemenuhan ${evidence.originalName} dihapus dari pesanan.`,
      metadata: {
        evidenceId: evidence.id,
        originalName: evidence.originalName
      }
    });

    return evidence;
  });

  await cleanupStoredFile(result.storageUrl, {
    operation: 'DELETE',
    targetType,
    targetId,
    evidenceId
  });

  return { id: result.id };
}

module.exports = {
  getDocument,
  list,
  preflightUpload,
  remove,
  upload
};
