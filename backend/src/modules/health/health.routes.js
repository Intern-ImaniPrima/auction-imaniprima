const express = require('express');
const { healthReadinessRateLimiter } = require('../../middlewares/rate-limit.middleware');
const healthController = require('./health.controller');

const router = express.Router();

router.get('/', healthController.legacyHealth);
router.get('/live', healthController.liveness);
router.get('/ready', healthReadinessRateLimiter, healthController.readiness);
router.get('/db', healthReadinessRateLimiter, healthController.databaseHealth);

module.exports = router;
