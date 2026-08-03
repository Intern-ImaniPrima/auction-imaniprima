const { IDEMPOTENCY_HEADERS } = require('../../constants/idempotency');
const { successResponse } = require('../../utils/api-response');
const paymentService = require('./payment.service');

async function create(req, res, next) {
  try {
    const result = await paymentService.create(req.auth, req.user, req.body, req.idempotencyKey);
    res.set(IDEMPOTENCY_HEADERS.REPLAYED, String(result.replayed));
    res.locals.idempotencyReplayed = result.replayed;

    return successResponse(res, {
      statusCode: 201,
      message: 'Payment completed successfully',
      data: result.data
    });
  } catch (error) {
    return next(error);
  }
}

async function markAsPaid(req, res, next) {
  try {
    const result = await paymentService.markAsPaid(req.auth, req.body, req.idempotencyKey);
    res.set(IDEMPOTENCY_HEADERS.REPLAYED, String(result.replayed));
    res.locals.idempotencyReplayed = result.replayed;

    return successResponse(res, {
      statusCode: 201,
      message: 'Payment marked as paid successfully',
      data: result.data
    });
  } catch (error) {
    return next(error);
  }
}

async function list(req, res, next) {
  try {
    const data = await paymentService.list(req.query);

    return successResponse(res, {
      message: 'Payments retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listMine(req, res, next) {
  try {
    const data = await paymentService.listMine(req.auth, req.query);

    return successResponse(res, {
      message: 'My payments retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getById(req, res, next) {
  try {
    const data = await paymentService.getById(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Payment retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getReceipt(req, res, next) {
  try {
    const data = await paymentService.getReceipt(
      req.params.targetType,
      req.params.targetId,
      req.auth
    );

    return successResponse(res, {
      message: 'Payment receipt retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  create,
  getById,
  getReceipt,
  list,
  listMine,
  markAsPaid
};
