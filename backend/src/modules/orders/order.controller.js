const { successResponse } = require('../../utils/api-response');
const orderService = require('./order.service');
const orderChangeService = require('./order-change.service');

async function listChanges(req, res, next) {
  try {
    const data = await orderChangeService.list(req.params.id, req.auth);
    return successResponse(res, { message: 'Order change requests retrieved successfully', data });
  } catch (error) {
    return next(error);
  }
}

async function proposeChange(req, res, next) {
  try {
    const data = await orderChangeService.propose(req.params.id, req.auth, req.body);
    return successResponse(res, { statusCode: 201, message: 'Order change proposed successfully', data });
  } catch (error) {
    return next(error);
  }
}

function answerChange(action) {
  return async (req, res, next) => {
    try {
      const data = await orderChangeService[action](req.params.id, req.params.requestId, req.auth, req.body);
      return successResponse(res, { message: 'Order change request updated successfully', data });
    } catch (error) {
      return next(error);
    }
  };
}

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
  acceptChange: answerChange('accept'),
  listChanges,
  proposeChange,
  rejectChange: answerChange('reject'),
  withdrawChange: answerChange('withdraw'),
  acknowledge,
  cancel,
  complete,
  getById,
  listTimeline,
  list,
  listMine,
  listWorkspace
};
