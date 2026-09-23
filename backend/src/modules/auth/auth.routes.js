const express = require('express');

const authController = require('./auth.controller');
const {
  confirmEmailVerificationSchema,
  forgotPasswordSchema,
  loginSchema,
  logoutSchema,
  refreshSchema,
  registerSchema,
  requestEmailVerificationSchema,
  resetPasswordSchema
} = require('./auth.validation');
const { validateBody } = require('../../middlewares/validate.middleware');

const router = express.Router();

router.post('/register', validateBody(registerSchema), authController.register);
router.post('/login', validateBody(loginSchema), authController.login);
router.post('/refresh', validateBody(refreshSchema), authController.refresh);
router.post('/logout', validateBody(logoutSchema), authController.logout);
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

module.exports = router;
