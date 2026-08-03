const { successResponse } = require('../../utils/api-response');
const auditLogService = require('./audit-log.service');

async function list(req, res, next) {
  try {
    const data = await auditLogService.list(req.query);

    return successResponse(res, {
      message: 'Audit logs retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getById(req, res, next) {
  try {
    const data = await auditLogService.getById(req.params.id);

    return successResponse(res, {
      message: 'Audit log retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getById,
  list
};
