const { successResponse } = require('../../utils/api-response');
const notificationOutboxAdminService = require('./notification-outbox-admin.service');

async function getMetrics(req, res, next) {
  try {
    const data = await notificationOutboxAdminService.getMetrics();

    return successResponse(res, {
      message: 'Notification outbox metrics retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listEvents(req, res, next) {
  try {
    const data = await notificationOutboxAdminService.listEvents(req.query);

    return successResponse(res, {
      message: 'Notification outbox events retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function retryFailedEvent(req, res, next) {
  try {
    const data = await notificationOutboxAdminService.retryFailedEvent(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Notification outbox event queued for retry successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getMetrics,
  listEvents,
  retryFailedEvent
};
