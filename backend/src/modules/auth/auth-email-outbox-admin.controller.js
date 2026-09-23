const { successResponse } = require('../../utils/api-response');
const authEmailOutboxAdminService = require('./auth-email-outbox-admin.service');

async function getMetrics(req, res, next) {
  try {
    const data = await authEmailOutboxAdminService.getMetrics();

    return successResponse(res, {
      message: 'Auth email outbox metrics retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listEvents(req, res, next) {
  try {
    const data = await authEmailOutboxAdminService.listEvents(req.query);

    return successResponse(res, {
      message: 'Auth email outbox events retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getMetrics,
  listEvents
};
