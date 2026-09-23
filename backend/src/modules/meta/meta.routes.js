const express = require('express');

const metaController = require('./meta.controller');
const { setSwaggerUiHeaders, swaggerUiAssets } = require('./meta-swagger-ui');

const router = express.Router();

router.get('/', metaController.getMetadata);
router.get('/contract', metaController.getContract);
router.get('/docs', setSwaggerUiHeaders, metaController.getSwaggerUi);
router.use('/docs', setSwaggerUiHeaders, ...swaggerUiAssets);
router.get('/openapi.json', metaController.getOpenApi);

module.exports = router;
