const { successResponse } = require('../../utils/api-response');
const userService = require('./user.service');

async function list(req, res, next) {
  try {
    const data = await userService.list(req.query);

    return successResponse(res, {
      message: 'Users retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getMe(req, res, next) {
  try {
    const data = await userService.getMe(req.auth);

    return successResponse(res, {
      message: 'Current user retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function updateMe(req, res, next) {
  try {
    const data = await userService.updateMe(req.auth, req.body);

    return successResponse(res, {
      message: 'Current user updated successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getById(req, res, next) {
  try {
    const data = await userService.getById(req.params.id);

    return successResponse(res, {
      message: 'User retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getActivitySummary(req, res, next) {
  try {
    const data = await userService.getActivitySummary(req.params.id);

    return successResponse(res, {
      message: 'User activity summary retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listAuditLogs(req, res, next) {
  try {
    const data = await userService.listAuditLogs(req.params.id, req.query);

    return successResponse(res, {
      message: 'User audit logs retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function updateStatus(req, res, next) {
  try {
    const data = await userService.updateStatus(req.params.id, req.auth, req.body);

    return successResponse(res, {
      message: 'User status updated successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function updateRoles(req, res, next) {
  try {
    const data = await userService.updateRoles(req.params.id, req.auth, req.body);

    return successResponse(res, {
      message: 'User roles updated successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getActivitySummary,
  getById,
  getMe,
  list,
  listAuditLogs,
  updateMe,
  updateRoles,
  updateStatus
};
