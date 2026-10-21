const { successResponse } = require('../../utils/api-response');
const service = require('./inventory-pool.service');

async function list(req, res, next) {
  try {
    return successResponse(res, {
      data: await service.list(req.auth, req.query),
      message: 'Daftar sumber stok berhasil diambil.'
    });
  } catch (error) {
    return next(error);
  }
}
async function get(req, res, next) {
  try {
    return successResponse(res, {
      data: await service.getById(req.params.id, req.auth),
      message: 'Sumber stok berhasil diambil.'
    });
  } catch (error) {
    return next(error);
  }
}
async function create(req, res, next) {
  try {
    return successResponse(res, {
      statusCode: 201,
      data: await service.create(req.auth, req.body),
      message: 'Sumber stok dibuat.'
    });
  } catch (error) {
    return next(error);
  }
}
async function link(req, res, next) {
  try {
    return successResponse(res, {
      data: await service.link(req.params.id, req.auth, req.body.assetId),
      message: 'Listing dihubungkan ke sumber stok.'
    });
  } catch (error) {
    return next(error);
  }
}
async function update(req, res, next) {
  try {
    return successResponse(res, {
      data: await service.update(req.params.id, req.auth, req.body),
      message: 'Sumber stok diperbarui.'
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = { list, get, create, link, update };
