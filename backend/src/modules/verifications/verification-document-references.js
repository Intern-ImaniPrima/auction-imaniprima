const verificationDocumentReferenceSelect = {
  documentUrl: true,
  attachments: { select: { documentUrl: true } }
};

function verificationDocumentUrls(request) {
  return [request.documentUrl, ...(request.attachments || []).map((item) => item.documentUrl)].filter(
    Boolean
  );
}

module.exports = { verificationDocumentReferenceSelect, verificationDocumentUrls };
