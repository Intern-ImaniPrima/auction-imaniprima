function serializeUploader(uploader) {
  if (!uploader) {
    return null;
  }

  return {
    id: uploader.id,
    name: uploader.name,
    email: uploader.email
  };
}

function serializeFulfillmentEvidence(evidence) {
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
    uploader: serializeUploader(evidence.uploader)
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
