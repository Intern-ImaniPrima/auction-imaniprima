const authService = require('./auth.service');
const { successResponse } = require('../../utils/api-response');
const { setBrowserSession, clearBrowserSession } = require('./browser-session');

async function register(req, res, next) {
  try {
    let data = await authService.register(req.body);
    if (req.browserSession) data = setBrowserSession(res, data);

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
    let data = await authService.login(req.body);
    if (req.browserSession && data.tokens) data = setBrowserSession(res, data);

    return successResponse(res, {
      message: data.mfaRequired ? 'Second authentication factor required' : 'Login successful',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function refresh(req, res, next) {
  try {
    let data = await authService.refresh(req.body);
    if (req.browserSession) data = setBrowserSession(res, data);

    return successResponse(res, {
      message: 'Token refreshed successfully',
      data
    });
  } catch (error) {
    if (req.browserSession && error.statusCode === 401) clearBrowserSession(res);
    return next(error);
  }
}

async function logout(req, res, next) {
  try {
    const data =
      req.browserSession && !req.browserRefreshToken
        ? { revoked: false }
        : await authService.logout(req.body);
    if (req.browserSession) clearBrowserSession(res);

    return successResponse(res, {
      message: 'Logout successful',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function resume(req, res, next) {
  try {
    const data = await authService.resumeBrowserSession({ refreshToken: req.browserRefreshToken });
    return successResponse(res, { message: 'Browser session restored', data });
  } catch (error) {
    if (error.statusCode === 401) clearBrowserSession(res);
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

async function changePassword(req, res, next) {
  try {
    let data = await authService.changePassword(req.auth, req.body);
    if (req.browserSession) data = setBrowserSession(res, data);

    return successResponse(res, {
      message: 'Password changed successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  changePassword,
  confirmEmailVerification,
  forgotPassword,
  login,
  logout,
  refresh,
  register,
  requestEmailVerification,
  resetPassword,
  resume
};
