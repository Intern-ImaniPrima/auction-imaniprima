const express = require('express');

const metaController = require('./meta.controller');

const router = express.Router();

router.get('/', metaController.getMetadata);
router.get('/contract', metaController.getContract);
router.get('/openapi.json', metaController.getOpenApi);

module.exports = router;
