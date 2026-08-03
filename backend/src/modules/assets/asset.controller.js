const { successResponse } = require('../../utils/api-response');
const assetService = require('./asset.service');

async function create(req, res, next) {
  try {
    const data = await assetService.create(req.auth, req.user, req.body);

    return successResponse(res, {
      statusCode: 201,
      message: 'Asset created successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function list(req, res, next) {
  try {
    const data = await assetService.list(req.query, req.auth);

    return successResponse(res, {
      message: 'Assets retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listMine(req, res, next) {
  try {
    const data = await assetService.listMine(req.auth.userId, req.query);

    return successResponse(res, {
      message: 'My assets retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getById(req, res, next) {
  try {
    const data = await assetService.getById(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Asset retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function update(req, res, next) {
  try {
    const data = await assetService.update(req.params.id, req.auth, req.user, req.body);

    return successResponse(res, {
      message: 'Asset updated successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function archive(req, res, next) {
  try {
    const data = await assetService.archive(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Asset archived successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function submit(req, res, next) {
  try {
    const data = await assetService.submit(req.params.id, req.auth, req.user);

    return successResponse(res, {
      message: 'Asset submitted successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function review(req, res, next) {
  try {
    const data = await assetService.review(req.params.id, req.auth, req.body);

    return successResponse(res, {
      message: 'Asset review completed successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function deactivate(req, res, next) {
  try {
    const data = await assetService.deactivate(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Asset deactivated successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  archive,
  create,
  deactivate,
  getById,
  list,
  listMine,
  review,
  submit,
  update
};
