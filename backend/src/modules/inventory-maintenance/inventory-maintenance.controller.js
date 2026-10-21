const { successResponse } = require('../../utils/api-response');
const service = require('./inventory-maintenance.service');

async function list(req, res, next) {
  try {
    const data = await service.list(req.params.id, req.auth, req.query);
    return successResponse(res, { message: 'Daftar maintenance berhasil diambil.', data });
  } catch (error) {
    return next(error);
  }
}

async function create(req, res, next) {
  try {
    const data = await service.create(req.params.id, req.auth, req.body);
    return successResponse(res, { statusCode: 201, message: 'Maintenance tersimpan.', data });
  } catch (error) {
    return next(error);
  }
}

async function cancel(req, res, next) {
  try {
    const data = await service.cancel(req.params.id, req.params.maintenanceId, req.auth);
    return successResponse(res, { message: 'Maintenance dibatalkan.', data });
  } catch (error) {
    return next(error);
  }
}

module.exports = { list, create, cancel };
