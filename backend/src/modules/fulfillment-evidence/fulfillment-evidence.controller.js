const { successResponse } = require('../../utils/api-response');
const { sendStorageDownload } = require('../../utils/storage-download');
const fulfillmentEvidenceService = require('./fulfillment-evidence.service');

function list(targetType) {
  return async (req, res, next) => {
    try {
      const data = await fulfillmentEvidenceService.list(targetType, req.params.id, req.auth);
      return successResponse(res, {
        message: 'Fulfillment evidence retrieved successfully',
        data
      });
    } catch (error) {
      return next(error);
    }
  };
}

function upload(targetType) {
  return async (req, res, next) => {
    try {
      const data = await fulfillmentEvidenceService.upload(
        targetType,
        req.params.id,
        req.auth,
        req.body,
        req.file
      );
      return successResponse(res, {
        statusCode: 201,
        message: 'Fulfillment evidence uploaded successfully',
        data
      });
    } catch (error) {
      return next(error);
    }
  };
}

function download(targetType) {
  return async (req, res, next) => {
    try {
      const evidence = await fulfillmentEvidenceService.getDocument(
        targetType,
        req.params.id,
        req.params.evidenceId,
        req.auth
      );
      return sendStorageDownload(res, evidence);
    } catch (error) {
      return next(error);
    }
  };
}

function remove(targetType) {
  return async (req, res, next) => {
    try {
      const data = await fulfillmentEvidenceService.remove(
        targetType,
        req.params.id,
        req.params.evidenceId,
        req.auth
      );
      return successResponse(res, {
        message: 'Fulfillment evidence removed successfully',
        data
      });
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = {
  download,
  list,
  remove,
  upload
};
