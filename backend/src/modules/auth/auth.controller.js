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

async function requestEmailVerification(req, res, next) {
  try {
    const data = await authService.requestEmailVerification(req.body);

    return successResponse(res, {
      message: 'If the email can be verified, a verification link has been sent',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function confirmEmailVerification(req, res, next) {
  try {
    const data = await authService.confirmEmailVerification(req.body);

    return successResponse(res, {
      message: 'Email verified successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function forgotPassword(req, res, next) {
  try {
    const data = await authService.forgotPassword(req.body);

    return successResponse(res, {
      message: 'If the email is registered, a password reset link has been sent',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function resetPassword(req, res, next) {
  try {
    const data = await authService.resetPassword(req.body);

    return successResponse(res, {
      message: 'Password reset successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  confirmEmailVerification,
  forgotPassword,
  login,
  logout,
  refresh,
  register,
  requestEmailVerification,
  resetPassword
};
