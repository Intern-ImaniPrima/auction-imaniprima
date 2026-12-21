const { canViewPrivateData } = require('../../utils/authorization');

function serializeUserSummary(user) {
  if (!user) {
    return null;
  }

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    verificationStatus: user.verificationStatus,
    status: user.status
  };
}

function serializeReviewerSummary(reviewer, auth = null) {
  if (!reviewer) {
    return null;
  }

  return {
    id: reviewer.id,
    name: reviewer.name,
    email: auth && canViewPrivateData(auth, reviewer.id) ? reviewer.email : null
  };
}

function serializeVerificationRequest(verificationRequest, auth = null) {
  return {
    id: verificationRequest.id,
    userId: verificationRequest.userId,
    status: verificationRequest.status,
    documentType: verificationRequest.documentType,
    documentNumber: verificationRequest.documentNumber,
    documentUrl: verificationRequest.documentUrl,
    documentOriginalName: verificationRequest.documentOriginalName,
    documentMimeType: verificationRequest.documentMimeType,
    documentSizeBytes: verificationRequest.documentSizeBytes,
    ...(verificationRequest.attachments?.length
      ? {
          attachments: verificationRequest.attachments.map(
            ({ id, documentType, documentOriginalName, documentMimeType, documentSizeBytes }) => ({
              id,
              documentType,
              documentOriginalName,
              documentMimeType,
              documentSizeBytes
            })
          )
        }
      : {}),
    companyName: verificationRequest.companyName,
    submittedNote: verificationRequest.submittedNote,
    reviewNote: verificationRequest.reviewNote,
    reviewerId: verificationRequest.reviewerId,
    reviewedAt: verificationRequest.reviewedAt,
    createdAt: verificationRequest.createdAt,
    updatedAt: verificationRequest.updatedAt,
    user: serializeUserSummary(verificationRequest.user),
    reviewer: serializeReviewerSummary(verificationRequest.reviewer, auth)
  };
}

const verificationRequestInclude = {
  attachments: { orderBy: { position: 'asc' } },
  user: {
    select: {
      id: true,
      name: true,
      email: true,
      verificationStatus: true,
      status: true
    }
  },
  reviewer: {
    select: {
      id: true,
      name: true,
      email: true
    }
  }
};

module.exports = {
  serializeVerificationRequest,
  verificationRequestInclude
};
