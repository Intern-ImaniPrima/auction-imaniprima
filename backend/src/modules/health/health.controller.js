const { successResponse } = require('../../utils/api-response');
const healthService = require('./health.service');

function liveness(req, res) {
  return successResponse(res, {
    message: 'Service is alive',
    data: healthService.getLiveness()
  });
}

function legacyHealth(req, res) {
  return successResponse(res, {
    message: 'Service is healthy',
    data: {
      ...healthService.getLiveness(),
      status: 'ok'
    }
  });
}

async function readiness(req, res, next) {
  try {
    const result = await healthService.getReadiness();

    if (!result.ready) {
      return res.status(503).json({
        success: false,
        message: 'Service is not ready',
        data: result.data,
        requestId: req.id || null
      });
    }

    return successResponse(res, {
      message: 'Service is ready',
      data: result.data
    });
  } catch (error) {
    return next(error);
  }
}

async function databaseHealth(req, res, next) {
  try {
    const result = await healthService.getReadiness();
    const database = result.data.checks.database;

    if (!result.ready) {
      return res.status(503).json({
        success: false,
        message: 'Database connection is unavailable',
        data: {
          database: 'postgresql',
          ...database,
          timestamp: result.data.timestamp
        },
        requestId: req.id || null
      });
    }

    return successResponse(res, {
      message: 'Database connection is healthy',
      data: {
        database: 'postgresql',
        status: 'ok',
        latencyMs: database.latencyMs,
        timestamp: result.data.timestamp
      }
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  databaseHealth,
  legacyHealth,
  liveness,
  readiness
};
