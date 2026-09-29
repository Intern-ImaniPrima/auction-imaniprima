const { successResponse } = require('../../utils/api-response');
const buyerRequestWorkspaceService = require('./buyer-request-workspace.service');
const serviceRequestService = require('./service-request.service');

async function create(req, res, next) {
  try {
    const data = await serviceRequestService.create(req.auth, req.user, req.body);

    return successResponse(res, {
      statusCode: 201,
      message: 'Service request created successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function list(req, res, next) {
  try {
    const data = await serviceRequestService.list(req.query, req.auth);

    return successResponse(res, {
      message: 'Service requests retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listMine(req, res, next) {
  try {
    const data = await serviceRequestService.listMine(req.auth, req.query);

    return successResponse(res, {
      message: 'My service requests retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listMyWorkspace(req, res, next) {
  try {
    const data = await buyerRequestWorkspaceService.list(req.auth, req.query);

    return successResponse(res, {
      message: 'Buyer request workspace retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getById(req, res, next) {
  try {
    const data = await serviceRequestService.getById(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Service request retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function update(req, res, next) {
  try {
    const data = await serviceRequestService.update(req.params.id, req.auth, req.user, req.body);

    return successResponse(res, {
      message: 'Service request updated successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function open(req, res, next) {
  try {
    const data = await serviceRequestService.open(req.params.id, req.auth, req.user);

    return successResponse(res, {
      message: 'Service request opened successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function cancel(req, res, next) {
  try {
    const data = await serviceRequestService.cancel(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Service request cancelled successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  cancel,
  create,
  getById,
  list,
  listMine,
  listMyWorkspace,
  open,
  update
};
