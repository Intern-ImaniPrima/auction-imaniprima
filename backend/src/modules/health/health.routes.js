const express = require('express');
const prisma = require('../../config/prisma');
const { successResponse } = require('../../utils/api-response');

const router = express.Router();

router.get('/', (req, res) => {
  return successResponse(res, {
    message: 'Service is healthy',
    data: {
      service: 'auction-imaniprima-api',
      status: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString()
    }
  });
});

router.get('/db', async (req, res, next) => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    return successResponse(res, {
      message: 'Database connection is healthy',
      data: {
        database: 'postgresql',
        status: 'ok',
        timestamp: new Date().toISOString()
      }
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
