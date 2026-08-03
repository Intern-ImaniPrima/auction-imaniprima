const { IDEMPOTENCY_HEADERS } = require('../../constants/idempotency');
const { successResponse } = require('../../utils/api-response');
const walletService = require('./wallet.service');

async function getMine(req, res, next) {
  try {
    const data = await walletService.getMine(req.auth);

    return successResponse(res, {
      message: 'Wallet retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function topUp(req, res, next) {
  try {
    const result = await walletService.topUp(req.auth, req.body, req.idempotencyKey);
    res.set(IDEMPOTENCY_HEADERS.REPLAYED, String(result.replayed));
    res.locals.idempotencyReplayed = result.replayed;

    return successResponse(res, {
      statusCode: 201,
      message: 'Wallet topped up successfully',
      data: result.data
    });
  } catch (error) {
    return next(error);
  }
}

async function listTransactions(req, res, next) {
  try {
    const data = await walletService.listTransactions(req.auth, req.query);

    return successResponse(res, {
      message: 'Wallet transactions retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listAllTransactions(req, res, next) {
  try {
    const data = await walletService.listAllTransactions(req.query);

    return successResponse(res, {
      message: 'Wallet transactions retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getMine,
  listAllTransactions,
  listTransactions,
  topUp
};
