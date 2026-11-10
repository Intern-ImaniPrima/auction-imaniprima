const { IDEMPOTENCY_HEADERS } = require('../../constants/idempotency');
const { successResponse } = require('../../utils/api-response');
const orderGroupService = require('./order-group.service');

async function getById(req, res, next) {
  try {
    const data = await orderGroupService.getById(req.params.id, req.auth);
    return successResponse(res, { message: 'Order group retrieved successfully', data });
  } catch (error) {
    return next(error);
  }
}

function settled(message, operation) {
  return async (req, res, next) => {
    try {
      const result = await operation(req);
      res.set(IDEMPOTENCY_HEADERS.REPLAYED, String(result.replayed));
      res.locals.idempotencyReplayed = result.replayed;
      return successResponse(res, { statusCode: 201, message, data: result.data });
    } catch (error) {
      return next(error);
    }
  };
}

const pay = settled('Order group paid successfully', (req) =>
  orderGroupService.pay(req.auth, req.user, req.params.id, req.idempotencyKey)
);

const markAsPaid = settled('Order group marked as paid successfully', (req) =>
  orderGroupService.markAsPaid(req.auth, req.params.id, req.body, req.idempotencyKey)
);

async function cancel(req, res, next) {
  try {
    const data = await orderGroupService.cancel(req.params.id, req.auth, req.body);
    return successResponse(res, { message: 'Order group cancelled successfully', data });
  } catch (error) {
    return next(error);
  }
}

module.exports = { cancel, getById, markAsPaid, pay };
