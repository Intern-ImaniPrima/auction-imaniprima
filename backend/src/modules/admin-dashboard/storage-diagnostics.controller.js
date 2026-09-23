const { successResponse } = require('../../utils/api-response');
const storageDiagnosticsService = require('./storage-diagnostics.service');

async function getDiagnostics(req, res, next) {
  try {
    const data = await storageDiagnosticsService.getDiagnostics();

    return successResponse(res, {
      message: 'Storage diagnostics retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getDiagnostics
};
