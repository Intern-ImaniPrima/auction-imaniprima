const express = require('express');

const authController = require('./auth.controller');
const { loginSchema, logoutSchema, refreshSchema, registerSchema } = require('./auth.validation');
const { validateBody } = require('../../middlewares/validate.middleware');

const router = express.Router();

router.post('/register', validateBody(registerSchema), authController.register);
router.post('/login', validateBody(loginSchema), authController.login);
router.post('/refresh', validateBody(refreshSchema), authController.refresh);
router.post('/logout', validateBody(logoutSchema), authController.logout);

module.exports = router;
