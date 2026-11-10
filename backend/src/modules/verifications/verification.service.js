const path = require('path');

const env = require('../../config/env');
const prisma = require('../../config/prisma');
const { VERIFICATION_DECISIONS, VERIFICATION_REQUEST_STATUSES } = require('../../constants/verifications');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const HttpError = require('../../utils/http-error');
const {
  createStoredFileDownload,
  deleteStoredFile,
  saveVerificationDocument
} = require('../../utils/file-storage');
const { isAdmin } = require('../../utils/authorization');
const notificationService = require('../notifications/notification.service');
const { serializeVerificationRequest, verificationRequestInclude } = require('./verification.serializer');

async function assertCanSubmit(userId) {
  const user = await prisma.user.findUnique({
    where: {
      id: userId
    }
  });

  if (!user) {
    throw new HttpError(404, 'User not found');
  }

  if (user.verificationStatus === 'VERIFIED') {
    throw new HttpError(409, 'User is already verified');
  }

  const pendingRequest = await prisma.verificationRequest.findFirst({
    where: {
      userId,
      status: VERIFICATION_REQUEST_STATUSES.PENDING
    }
  });

  if (pendingRequest) {
    throw new HttpError(409, 'A pending verification request already exists');
  }

  return user;
}

async function createSubmittedRequest(userId, payload) {
  const [, verificationRequest] = await prisma.$transaction([
    prisma.user.update({
      where: {
        id: userId
      },
      data: {
        verificationStatus: 'PENDING'
      }
    }),
    prisma.verificationRequest.create({
      data: {
        userId,
        documentType: payload.documentType,
        documentNumber: payload.documentNumber || null,
        documentUrl: payload.documentUrl,
        documentOriginalName: payload.documentOriginalName || null,
        documentMimeType: payload.documentMimeType || null,
        documentSizeBytes: payload.documentSizeBytes || null,
        companyName: payload.companyName || null,
        submittedNote: payload.submittedNote || null
      },
      include: verificationRequestInclude
    })
  ]);

  return serializeVerificationRequest(verificationRequest);
}

async function submit(userId, payload) {
  if (env.nodeEnv === 'production') {
    throw new HttpError(410, 'Verification by document URL is disabled. Upload the document instead');
  }
  await assertCanSubmit(userId);
  return createSubmittedRequest(userId, payload);
}

async function submitWithUpload(userId, payload, file) {
  await assertCanSubmit(userId);

  const storedDocument = await saveVerificationDocument(file);

  try {
    return await createSubmittedRequest(userId, {
      ...payload,
      documentUrl: storedDocument.storageUrl,
      documentOriginalName: storedDocument.originalName,
      documentMimeType: storedDocument.mimetype,
      documentSizeBytes: storedDocument.size,
      submittedNote: payload.submittedNote || `Uploaded document: ${storedDocument.originalName}`
    });
  } catch (error) {
    await deleteStoredFile(storedDocument.storageUrl);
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

  return verificationRequests.map(serializeVerificationRequest);
}

async function list(query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = query.status
    ? {
        status: query.status
      }
    : {};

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
    items: verificationRequests.map(serializeVerificationRequest),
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

  const [, verificationRequest] = await prisma.$transaction([
    prisma.user.update({
      where: {
        id: existingRequest.userId
      },
      data: {
        verificationStatus: userVerificationStatus
      }
    }),
    prisma.verificationRequest.update({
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
    })
  ]);

  await notificationService.createForUser(prisma, {
    userId: verificationRequest.userId,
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
    referenceId: verificationRequest.id
  });

  return serializeVerificationRequest(verificationRequest);
}

async function getDocument(id, auth) {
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

  const extension = path.extname(verificationRequest.documentUrl);
  const downloadName = `${verificationRequest.documentType.toLowerCase()}-${verificationRequest.id}${extension}`;

  return createStoredFileDownload(verificationRequest.documentUrl, {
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
