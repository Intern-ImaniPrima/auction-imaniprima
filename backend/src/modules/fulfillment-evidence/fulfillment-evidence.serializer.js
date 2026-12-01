const { canViewPrivateData } = require('../../utils/authorization');

function serializeUploader(uploader, auth = null) {
  if (!uploader) {
    return null;
  }

  return {
    id: uploader.id,
    name: uploader.name,
    email: auth && canViewPrivateData(auth, uploader.id) ? uploader.email : null
  };
}

function serializeFulfillmentEvidence(evidence, auth = null) {
  return {
    id: evidence.id,
    targetType: evidence.targetType,
    orderId: evidence.orderId,
    rentalOrderId: evidence.rentalOrderId,
    uploaderId: evidence.uploaderId,
    originalName: evidence.originalName,
    mimeType: evidence.mimeType,
    sizeBytes: evidence.sizeBytes,
    note: evidence.note,
    createdAt: evidence.createdAt,
    uploader: serializeUploader(evidence.uploader, auth)
  };
}

const fulfillmentEvidenceInclude = {
  orderBy: {
    createdAt: 'asc'
  },
  include: {
    uploader: {
      select: {
        id: true,
        name: true,
        email: true
      }
    }
  }
};

module.exports = {
  fulfillmentEvidenceInclude,
  serializeFulfillmentEvidence
};
