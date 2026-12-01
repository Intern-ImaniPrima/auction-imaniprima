const express = require('express');

const metaController = require('./meta.controller');
const { setSwaggerUiHeaders, swaggerUiAssets } = require('./meta-swagger-ui');
const { listRegions } = require('../regions/region.service');
const { successResponse } = require('../../utils/api-response');

const router = express.Router();
const mapsController = require('./maps.controller');
const { authenticate } = require('../../middlewares/auth.middleware');
const { createRateLimiter, regionRateLimiter } = require('../../middlewares/rate-limit.middleware');
const mapsLimit = createRateLimiter({
  windowMs: 60_000,
  limit: 30,
  message: 'Terlalu banyak pencarian lokasi. Tunggu sebentar lalu coba lagi.'
});

router.get('/maps/config', mapsController.configuration);
router.get('/upload-policy', metaController.getUploadPolicy);
router.get('/booking-policy', authenticate, metaController.getBookingPolicy);
router.get('/maps/search', authenticate, mapsLimit, mapsController.search);
router.get('/maps/reverse', authenticate, mapsLimit, mapsController.reverse);
router.get('/maps/resolve-link', authenticate, mapsLimit, mapsController.resolveLink);

router.get('/', metaController.getMetadata);
router.get('/regions/:level', regionRateLimiter, async (req, res, next) => {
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
