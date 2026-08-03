const { successResponse } = require('../../utils/api-response');
const bidService = require('./bid.service');

async function create(req, res, next) {
  try {
    const data = await bidService.create(req.auth, req.user, req.body);

    return successResponse(res, {
      statusCode: 201,
      message: 'Bid created successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function list(req, res, next) {
  try {
    const data = await bidService.list(req.query, req.auth);

    return successResponse(res, {
      message: 'Bids retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listMine(req, res, next) {
  try {
    const data = await bidService.listMine(req.auth, req.query);

    return successResponse(res, {
      message: 'My bids retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getById(req, res, next) {
  try {
    const data = await bidService.getById(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Bid retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function withdraw(req, res, next) {
  try {
    const data = await bidService.withdraw(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Bid withdrawn successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  create,
  getById,
  list,
  listMine,
  withdraw
};
