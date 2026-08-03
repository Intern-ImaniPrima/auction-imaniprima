const { successResponse } = require('../../utils/api-response');
const notificationService = require('./notification.service');

async function list(req, res, next) {
  try {
    const data = await notificationService.list(req.query);

    return successResponse(res, {
      message: 'Notifications retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listMine(req, res, next) {
  try {
    const data = await notificationService.listMine(req.auth, req.query);

    return successResponse(res, {
      message: 'My notifications retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function markRead(req, res, next) {
  try {
    const data = await notificationService.markRead(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Notification marked as read successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function markAllRead(req, res, next) {
  try {
    const data = await notificationService.markAllRead(req.auth);

    return successResponse(res, {
      message: 'Notifications marked as read successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  list,
  listMine,
  markAllRead,
  markRead
};
