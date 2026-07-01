const { successResponse } = require('../../utils/api-response');
const verificationService = require('./verification.service');

async function submit(req, res, next) {
  try {
    const data = await verificationService.submit(req.auth.userId, req.body);

    return successResponse(res, {
      statusCode: 201,
      message: 'Verification request submitted successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getMine(req, res, next) {
  try {
    const data = await verificationService.getMine(req.auth.userId);

    return successResponse(res, {
      message: 'Verification requests retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function list(req, res, next) {
  try {
    const data = await verificationService.list(req.query);

    return successResponse(res, {
      message: 'Verification requests retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function review(req, res, next) {
  try {
    const data = await verificationService.review(req.params.id, req.auth.userId, req.body);

    return successResponse(res, {
      message: 'Verification request reviewed successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getMine,
  list,
  review,
  submit
};
