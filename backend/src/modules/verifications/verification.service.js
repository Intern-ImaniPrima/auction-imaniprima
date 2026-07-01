const prisma = require('../../config/prisma');
const {
  VERIFICATION_DECISIONS,
  VERIFICATION_REQUEST_STATUSES
} = require('../../constants/verifications');
const HttpError = require('../../utils/http-error');
const {
  serializeVerificationRequest,
  verificationRequestInclude
} = require('./verification.serializer');

async function submit(userId, payload) {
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
        companyName: payload.companyName || null,
        submittedNote: payload.submittedNote || null
      },
      include: verificationRequestInclude
    })
  ]);

  return serializeVerificationRequest(verificationRequest);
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

  const userVerificationStatus = payload.decision === VERIFICATION_DECISIONS.APPROVE ? 'VERIFIED' : 'REJECTED';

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

  return serializeVerificationRequest(verificationRequest);
}

module.exports = {
  getMine,
  list,
  review,
  submit
};
