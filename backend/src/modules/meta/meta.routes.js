const express = require('express');

const metaController = require('./meta.controller');
const { setSwaggerUiHeaders, swaggerUiAssets } = require('./meta-swagger-ui');
const { listRegions } = require('../regions/region.service');
const { successResponse } = require('../../utils/api-response');

const router = express.Router();

router.get('/', metaController.getMetadata);
router.get('/regions/:level', async (req, res, next) => {
  try {
    const data = await listRegions(req.params.level, req.query.parent || '');
    return successResponse(res, { message: 'Daftar wilayah', data });
  } catch (error) {
    return next(error);
  }
});
router.get('/contract', metaController.getContract);
router.get('/docs', setSwaggerUiHeaders, metaController.getSwaggerUi);
router.use('/docs', setSwaggerUiHeaders, ...swaggerUiAssets);
router.get('/openapi.json', metaController.getOpenApi);

module.exports = router;
