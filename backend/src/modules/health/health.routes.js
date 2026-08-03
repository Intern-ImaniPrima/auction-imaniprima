const express = require('express');
const healthController = require('./health.controller');

const router = express.Router();

router.get('/', healthController.legacyHealth);
router.get('/live', healthController.liveness);
router.get('/ready', healthController.readiness);
router.get('/db', healthController.databaseHealth);

module.exports = router;
