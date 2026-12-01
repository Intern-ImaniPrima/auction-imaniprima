const router = require('express').Router();
const { z } = require('zod');
const { validateQuery, validateParams } = require('../../middlewares/validate.middleware');
const {
  assetAvailabilityParamsSchema,
  listAvailabilityQuerySchema
} = require('../availabilities/availability.validation');
const { createRateLimiter } = require('../../middlewares/rate-limit.middleware');
const { listRentalCatalogQuerySchema } = require('../rentals/rental.validation');
const { successResponse } = require('../../utils/api-response');
const service = require('./public-catalog.service');
const auctionQuery = z.object({
  q: z.string().trim().max(200).optional(),
  categoryId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(24).default(12)
});

router.use(
  createRateLimiter({
    windowMs: 60_000,
    limit: 120,
    message: 'Terlalu banyak permintaan katalog. Tunggu sebentar lalu coba lagi.'
  })
);
router.get('/catalog', validateQuery(listRentalCatalogQuerySchema), async (req, res, next) => {
  try {
    return successResponse(res, { message: 'Katalog publik', data: await service.list(req.query) });
  } catch (error) {
    return next(error);
  }
});
router.get(
  '/categories',
  validateQuery(
    z.object({
      page: z.coerce.number().int().min(1).max(10000).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(100)
    })
  ),
  async (req, res, next) => {
    try {
      return successResponse(res, { message: 'Kategori publik', data: await service.categories(req.query) });
    } catch (error) {
      return next(error);
    }
  }
);
router.get('/listings/:assetId', validateParams(assetAvailabilityParamsSchema), async (req, res, next) => {
  try {
    return successResponse(res, { data: await service.detail(req.params.assetId) });
  } catch (error) {
    return next(error);
  }
});
router.get(
  '/listings/:assetId/availabilities',
  validateParams(assetAvailabilityParamsSchema),
  validateQuery(listAvailabilityQuerySchema),
  async (req, res, next) => {
    try {
      return successResponse(res, { data: await service.calendar(req.params.assetId, req.query) });
    } catch (error) {
      return next(error);
    }
  }
);
router.get('/auctions', validateQuery(auctionQuery), async (req, res, next) => {
  try {
    return successResponse(res, { data: await service.auctions(req.query) });
  } catch (error) {
    return next(error);
  }
});
router.get('/auctions/:id', validateParams(z.object({ id: z.string().uuid() })), async (req, res, next) => {
  try {
    return successResponse(res, { data: await service.auctionDetail(req.params.id) });
  } catch (error) {
    return next(error);
  }
});
module.exports = router;
