const authService = require('./auth.service');
const { successResponse } = require('../../utils/api-response');

async function register(req, res, next) {
  try {
    const data = await authService.register(req.body);

    return successResponse(res, {
      statusCode: 201,
      message: 'User registered successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function login(req, res, next) {
  try {
    const data = await authService.login(req.body);

    return successResponse(res, {
      message: 'Login successful',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function refresh(req, res, next) {
  try {
    const data = await authService.refresh(req.body);

    return successResponse(res, {
      message: 'Token refreshed successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function logout(req, res, next) {
  try {
    const data = await authService.logout(req.body);

    return successResponse(res, {
      message: 'Logout successful',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  login,
  logout,
  refresh,
  register
};
