const path = require('path');

const prisma = require('../../config/prisma');
const { VERIFICATION_DECISIONS, VERIFICATION_REQUEST_STATUSES } = require('../../constants/verifications');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const HttpError = require('../../utils/http-error');
const logger = require('../../utils/logger');
const {
  createStoredFileDownload,
  deleteStoredFile,
  saveVerificationDocument
} = require('../../utils/file-storage');
const { isAdmin } = require('../../utils/authorization');
const notificationService = require('../notifications/notification.service');
const { serializeVerificationRequest, verificationRequestInclude } = require('./verification.serializer');

async function assertCanSubmit(userId, client = prisma) {
  const user = await client.user.findUnique({
    where: {
      id: userId
    }
  });

  if (!user) {
    throw new HttpError(404, 'User not found');
  }

  if (user.verificationStatus === 'VERIFIED') {
    throw new HttpError(409, 'Akun sudah terverifikasi.', { code: 'VERIFICATION_ALREADY_VERIFIED' });
  }

  const pendingRequest = await client.verificationRequest.findFirst({
    where: {
      userId,
      status: VERIFICATION_REQUEST_STATUSES.PENDING
    }
  });

  if (pendingRequest) {
    throw new HttpError(409, 'Pengajuan verifikasi masih menunggu peninjauan Admin.', {
      code: 'VERIFICATION_PENDING'
    });
  }

  return user;
}

async function createSubmittedRequest(userId, payload) {
  const verificationRequest = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = CAST(${userId} AS uuid) FOR UPDATE`;
    await assertCanSubmit(userId, tx);
    await tx.user.update({
      where: {
        id: userId
      },
      data: {
        verificationStatus: 'PENDING'
      }
    });
    return tx.verificationRequest.create({
      data: {
        userId,
        documentType: payload.documentType,
        documentNumber: payload.documentNumber || null,
        documentUrl: payload.documentUrl,
        documentOriginalName: payload.documentOriginalName || null,
        documentMimeType: payload.documentMimeType || null,
        documentSizeBytes: payload.documentSizeBytes || null,
        companyName: payload.companyName || null,
        submittedNote: payload.submittedNote || null,
        ...(payload.attachments?.length ? { attachments: { create: payload.attachments } } : {})
      },
      include: verificationRequestInclude
    });
  });

  return serializeVerificationRequest(verificationRequest, { userId, roles: [] });
}

async function submit() {
  throw new HttpError(
    410,
    'Pengajuan melalui tautan dokumen tidak tersedia. Unggah dokumen verifikasi Anda.'
  );
}

function assertUploadedDocument(request) {
  const extensions = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
  const extension = extensions[request.documentMimeType];
  const valid =
    extension &&
    typeof request.documentOriginalName === 'string' &&
    request.documentOriginalName.trim() &&
    Number.isSafeInteger(request.documentSizeBytes) &&
    request.documentSizeBytes > 0 &&
    new RegExp(`^storage://verifications/[a-zA-Z0-9_-]+\\.${extension}$`).test(request.documentUrl);
  // URL-only submissions never received these server-written upload fields.
  if (!valid) {
    throw new HttpError(
      409,
      'Dokumen lama belum memiliki bukti unggahan yang valid. Tolak pengajuan lama bila masih menunggu, lalu unggah ulang dokumen.',
      { code: 'VERIFICATION_REUPLOAD_REQUIRED' }
    );
  }
}

function documentFields(storedDocument) {
  return {
    documentUrl: storedDocument.storageUrl,
    documentOriginalName: storedDocument.originalName,
    documentMimeType: storedDocument.mimetype,
    documentSizeBytes: storedDocument.size
  };
}

async function submitWithUpload(userId, payload, file, attachments = []) {
  await assertCanSubmit(userId);

  const stored = [];
  async function store(document) {
    const saved = await saveVerificationDocument(document);
    stored.push(saved);
    return documentFields(saved);
  }
  try {
    const primary = await store(file);
    const supplementary = [];
    for (const [position, attachment] of attachments.entries()) {
      supplementary.push({
        ...(await store(attachment.file)),
        documentType: attachment.documentType,
        position
      });
    }
    return await createSubmittedRequest(userId, {
      ...payload,
      ...primary,
      attachments: supplementary
    });
  } catch (error) {
    const cleanup = await Promise.allSettled(stored.map((document) => deleteStoredFile(document.storageUrl)));
    if (cleanup.some((result) => result.status === 'rejected')) {
      logger.warn('verification_upload_cleanup_failed', { userId });
    }
    throw error;
  }
}

async function getMine(userId) {
  const verificationRequests = await prisma.verificationRequest.findMany({
    where: {
      userId
    },
    orderBy: {
      createdAt: 'desc'
    },
    include: verificationRequestInclude
  });

  return verificationRequests.map((item) => serializeVerificationRequest(item, { userId, roles: [] }));
}

async function list(query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = query.status
    ? {
        status: query.status
      }
    : {};

  if (query.q) {
    const contains = { contains: query.q, mode: 'insensitive' };
    where.OR = [
      { companyName: contains },
      { documentNumber: contains },
      { documentOriginalName: contains },
      { user: { is: { OR: [{ name: contains }, { email: contains }] } } }
    ];
  }

  const [total, verificationRequests] = await prisma.$transaction([
    prisma.verificationRequest.count({
      where
    }),
    prisma.verificationRequest.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: verificationRequestInclude
    })
  ]);

  return {
    items: verificationRequests.map((item) => serializeVerificationRequest(item, { roles: ['ADMIN'] })),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function review(id, reviewerId, payload) {
  const existingRequest = await prisma.verificationRequest.findUnique({
    where: {
      id
    }
  });

  if (!existingRequest) {
    throw new HttpError(404, 'Verification request not found');
  }

  if (existingRequest.status !== VERIFICATION_REQUEST_STATUSES.PENDING) {
    throw new HttpError(409, 'Verification request has already been reviewed');
  }

  const requestStatus =
    payload.decision === VERIFICATION_DECISIONS.APPROVE
      ? VERIFICATION_REQUEST_STATUSES.APPROVED
      : VERIFICATION_REQUEST_STATUSES.REJECTED;

  const userVerificationStatus =
    payload.decision === VERIFICATION_DECISIONS.APPROVE ? 'VERIFIED' : 'REJECTED';

  const verificationRequest = await prisma.$transaction(async (tx) => {
    // Submissions and reviews serialize on the same account before changing its verification.
    await tx.$queryRaw`SELECT id FROM users WHERE id = CAST(${existingRequest.userId} AS uuid) FOR UPDATE`;
    const current = await tx.verificationRequest.findUnique({
      where: { id },
      include: { attachments: true }
    });
    if (!current || current.status !== VERIFICATION_REQUEST_STATUSES.PENDING) {
      throw new HttpError(409, 'Pengajuan verifikasi ini sudah ditinjau.', {
        code: 'VERIFICATION_ALREADY_REVIEWED'
      });
    }
    if (payload.decision === VERIFICATION_DECISIONS.APPROVE) {
      assertUploadedDocument(current);
      for (const attachment of current.attachments || []) assertUploadedDocument(attachment);
    }
    await tx.user.update({
      where: {
        id: existingRequest.userId
      },
      data: {
        verificationStatus: userVerificationStatus
      }
    });
    const reviewed = await tx.verificationRequest.update({
      where: {
        id
      },
      data: {
        status: requestStatus,
        reviewNote: payload.reviewNote || null,
        reviewerId,
        reviewedAt: new Date()
      },
      include: verificationRequestInclude
    });

    await notificationService.createForUser(tx, {
      userId: reviewed.userId,
      type:
        requestStatus === VERIFICATION_REQUEST_STATUSES.APPROVED
          ? NOTIFICATION_TYPES.VERIFICATION_APPROVED
          : NOTIFICATION_TYPES.VERIFICATION_REJECTED,
      title:
        requestStatus === VERIFICATION_REQUEST_STATUSES.APPROVED
          ? 'Verification approved'
          : 'Verification rejected',
      message:
        requestStatus === VERIFICATION_REQUEST_STATUSES.APPROVED
          ? 'Dokumen verifikasi disetujui. Akun sudah berstatus verified.'
          : 'Dokumen verifikasi ditolak. Periksa catatan review dan ajukan ulang bila diperlukan.',
      referenceType: 'VERIFICATION_REQUEST',
      referenceId: reviewed.id
    });
    return reviewed;
  });

  return serializeVerificationRequest(verificationRequest, { userId: reviewerId, roles: ['ADMIN'] });
}

async function getDocument(id, auth, attachmentId) {
  const verificationRequest = await prisma.verificationRequest.findUnique({
    where: {
      id
    }
  });

  if (!verificationRequest) {
    throw new HttpError(404, 'Verification request not found');
  }

  if (!isAdmin(auth) && verificationRequest.userId !== auth.userId) {
    throw new HttpError(403, 'Verification document access is not allowed');
  }

  const document = attachmentId
    ? await prisma.verificationAttachment.findFirst({
        where: { id: attachmentId, verificationRequestId: id }
      })
    : verificationRequest;
  if (!document) throw new HttpError(404, 'Verification document not found');
  assertUploadedDocument(document);
  const extension = path.extname(document.documentUrl);
  const downloadName = `${document.documentType.toLowerCase()}-${document.id}${extension}`;

  return createStoredFileDownload(document.documentUrl, {
    disposition: 'attachment',
    downloadName
  });
}

module.exports = {
  getDocument,
  getMine,
  list,
  review,
  submit,
  submitWithUpload
};
