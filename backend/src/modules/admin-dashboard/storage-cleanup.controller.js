const { IDEMPOTENCY_HEADERS } = require('../../constants/idempotency');
const { successResponse } = require('../../utils/api-response');
const storageCleanupService = require('./storage-cleanup.service');

async function listRuns(req, res, next) {
  try {
    const data = await storageCleanupService.listRuns(req.query);

    return successResponse(res, {
      message: 'Storage cleanup runs retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function dryRun(req, res, next) {
  try {
    const data = await storageCleanupService.dryRun(req.auth, req.body);

    return successResponse(res, {
      statusCode: 201,
      message: 'Storage cleanup dry run completed successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function cleanup(req, res, next) {
  try {
    const result = await storageCleanupService.cleanup(req.auth, req.body, req.idempotencyKey);
    res.set(IDEMPOTENCY_HEADERS.REPLAYED, String(result.replayed));
    res.locals.idempotencyReplayed = result.replayed;

    return successResponse(res, {
      statusCode: 201,
      message: 'Storage cleanup completed successfully',
      data: result.data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  cleanup,
  dryRun,
  listRuns
};
