const { successResponse } = require('../../utils/api-response');
const orderService = require('./order.service');

async function list(req, res, next) {
  try {
    const data = await orderService.list(req.query);

    return successResponse(res, {
      message: 'Orders retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listMine(req, res, next) {
  try {
    const data = await orderService.listMine(req.auth, req.query);

    return successResponse(res, {
      message: 'My orders retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listWorkspace(req, res, next) {
  try {
    const data = await orderService.listWorkspace(req.auth, req.query);

    return successResponse(res, {
      message: 'Order workspace retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getById(req, res, next) {
  try {
    const data = await orderService.getById(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Order retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listTimeline(req, res, next) {
  try {
    const data = await orderService.listTimeline(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Order timeline retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function cancel(req, res, next) {
  try {
    const data = await orderService.cancel(req.params.id, req.auth, req.body);

    return successResponse(res, {
      message: 'Order cancelled successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function complete(req, res, next) {
  try {
    const data = await orderService.complete(req.params.id, req.auth, req.body);

    return successResponse(res, {
      message: 'Order completed successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function acknowledge(req, res, next) {
  try {
    const data = await orderService.acknowledge(req.params.id, req.auth, req.body);
    return successResponse(res, { message: 'Seller readiness confirmed', data });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  acknowledge,
  cancel,
  complete,
  getById,
  listTimeline,
  list,
  listMine,
  listWorkspace
};
