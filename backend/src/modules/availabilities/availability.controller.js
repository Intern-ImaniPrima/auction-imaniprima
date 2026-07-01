const { successResponse } = require('../../utils/api-response');
const availabilityService = require('./availability.service');

async function create(req, res, next) {
  try {
    const data = await availabilityService.create(req.params.assetId, req.auth, req.user, req.body);

    return successResponse(res, {
      statusCode: 201,
      message: 'Availability created successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function list(req, res, next) {
  try {
    const data = await availabilityService.list(req.params.assetId, req.auth, req.query);

    return successResponse(res, {
      message: 'Availabilities retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function update(req, res, next) {
  try {
    const data = await availabilityService.update(
      req.params.assetId,
      req.params.availabilityId,
      req.auth,
      req.user,
      req.body
    );

    return successResponse(res, {
      message: 'Availability updated successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function cancel(req, res, next) {
  try {
    const data = await availabilityService.cancel(req.params.assetId, req.params.availabilityId, req.auth);

    return successResponse(res, {
      message: 'Availability cancelled successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  cancel,
  create,
  list,
  update
};
