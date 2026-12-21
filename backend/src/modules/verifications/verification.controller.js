const { successResponse } = require('../../utils/api-response');
const { sendStorageDownload } = require('../../utils/storage-download');
const HttpError = require('../../utils/http-error');
const verificationService = require('./verification.service');

async function submit(req, res, next) {
  try {
    const data = await verificationService.submit(req.auth.userId, req.body);

    return successResponse(res, {
      statusCode: 201,
      message: 'Verification request submitted successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function submitWithUpload(req, res, next) {
  try {
    const attachments = req.files.attachments || [];
    const types = req.body.attachmentTypes || [];
    if (attachments.length !== types.length) {
      throw new HttpError(400, 'Pilih jenis untuk setiap dokumen pendukung.');
    }
    const args = [req.auth.userId, req.body, req.files.document[0]];
    if (attachments.length) {
      args.push(attachments.map((file, index) => ({ file, documentType: types[index] })));
    }
    const data = await verificationService.submitWithUpload(...args);

    return successResponse(res, {
      statusCode: 201,
      message: 'Verification request with document uploaded successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getMine(req, res, next) {
  try {
    const data = await verificationService.getMine(req.auth.userId);

    return successResponse(res, {
      message: 'Verification requests retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function list(req, res, next) {
  try {
    const data = await verificationService.list(req.query);

    return successResponse(res, {
      message: 'Verification requests retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function review(req, res, next) {
  try {
    const data = await verificationService.review(req.params.id, req.auth.userId, req.body);

    return successResponse(res, {
      message: 'Verification request reviewed successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getDocument(req, res, next) {
  try {
    const document = req.params.attachmentId
      ? await verificationService.getDocument(req.params.id, req.auth, req.params.attachmentId)
      : await verificationService.getDocument(req.params.id, req.auth);

    return sendStorageDownload(res, document);
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getDocument,
  getMine,
  list,
  review,
  submit,
  submitWithUpload
};
