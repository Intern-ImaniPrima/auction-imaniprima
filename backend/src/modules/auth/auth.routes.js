const express = require('express');

const authController = require('./auth.controller');
const mfaController = require('./mfa.controller');
const { browserTransport, requireBrowserSession } = require('./browser-session');
const { authenticate, authenticateMfaEnrollment } = require('../../middlewares/auth.middleware');
const {
  changePasswordSchema,
  confirmEmailVerificationSchema,
  forgotPasswordSchema,
  loginSchema,
  mfaSetupSchema,
  mfaConfirmSchema,
  mfaChangeSchema,
  logoutSchema,
  refreshSchema,
  registerSchema,
  requestEmailVerificationSchema,
  resetPasswordSchema
} = require('./auth.validation');
const { validateBody } = require('../../middlewares/validate.middleware');
const HttpError = require('../../utils/http-error');

const router = express.Router();

router.post('/register', browserTransport, validateBody(registerSchema), authController.register);
router.post('/login', browserTransport, validateBody(loginSchema), authController.login);
function cookieRefreshBody(req, res, next) {
  if (req.browserSession) {
    if (Object.keys(req.body || {}).length)
      return next(new HttpError(400, 'Browser session payload must be empty'));
    if (!req.browserRefreshToken) {
      if (req.path === '/logout') return authController.logout(req, res, next);
      return next(new HttpError(401, 'Browser session is not available'));
    }
    req.body = { refreshToken: req.browserRefreshToken || '' };
  }
  return next();
}
router.post('/session', browserTransport, requireBrowserSession, cookieRefreshBody, authController.resume);
router.post(
  '/refresh',
  browserTransport,
  cookieRefreshBody,
  validateBody(refreshSchema),
  authController.refresh
);
router.post(
  '/logout',
  browserTransport,
  cookieRefreshBody,
  validateBody(logoutSchema),
  authController.logout
);
router.get('/mfa', authenticateMfaEnrollment, mfaController.status);
router.post('/mfa/setup', authenticateMfaEnrollment, validateBody(mfaSetupSchema), mfaController.setup);
router.post('/mfa/confirm', authenticateMfaEnrollment, validateBody(mfaConfirmSchema), mfaController.confirm);
router.post('/mfa/disable', authenticateMfaEnrollment, validateBody(mfaChangeSchema), mfaController.disable);
router.post(
  '/mfa/recovery-codes',
  authenticateMfaEnrollment,
  validateBody(mfaChangeSchema),
  mfaController.recoveryCodes
);
router.post(
  '/email-verification/request',
  validateBody(requestEmailVerificationSchema),
  authController.requestEmailVerification
);
router.post(
  '/email-verification/confirm',
  validateBody(confirmEmailVerificationSchema),
  authController.confirmEmailVerification
);
router.post('/password/forgot', validateBody(forgotPasswordSchema), authController.forgotPassword);
router.post('/password/reset', validateBody(resetPasswordSchema), authController.resetPassword);
router.post(
  '/password/change',
  browserTransport,
  authenticate,
  validateBody(changePasswordSchema),
  authController.changePassword
);

module.exports = router;
