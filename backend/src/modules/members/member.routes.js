const express = require('express');
const { z } = require('zod');
const { authenticate } = require('../../middlewares/auth.middleware');
const { validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const { successResponse } = require('../../utils/api-response');
const service = require('./member.service');

const router = express.Router();
router.use(authenticate);
router.get(
  '/:id',
  validateParams(z.object({ id: z.uuid() })),
  validateQuery(
    z.object({
      page: z.coerce.number().int().min(1).max(10000).default(1),
      q: z.string().trim().max(120).optional()
    })
  ),
  async (req, res, next) => {
    try {
      return successResponse(res, { data: await service.profile(req.params.id, req.query) });
    } catch (error) {
      return next(error);
    }
  }
);
module.exports = router;
