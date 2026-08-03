const { successResponse } = require('../../utils/api-response');
const adminDashboardService = require('./admin-dashboard.service');

async function getSummary(req, res, next) {
  try {
    const data = await adminDashboardService.getSummary(req.query);

    return successResponse(res, {
      message: 'Admin dashboard summary retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getMarketplaceReport(req, res, next) {
  try {
    const data = await adminDashboardService.getMarketplaceReport(req.query);

    return successResponse(res, {
      message: 'Admin marketplace report retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getTimeseriesReport(req, res, next) {
  try {
    const data = await adminDashboardService.getTimeseriesReport(req.query);

    return successResponse(res, {
      message: 'Admin timeseries report retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getFinanceTransactionsReport(req, res, next) {
  try {
    const data = await adminDashboardService.getFinanceTransactionsReport(req.query);

    return successResponse(res, {
      message: 'Admin finance transactions report retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getPaymentReport(req, res, next) {
  try {
    const data = await adminDashboardService.getPaymentReport(req.query);

    return successResponse(res, {
      message: 'Admin payment report retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getFinanceTransactionsReport,
  getMarketplaceReport,
  getPaymentReport,
  getTimeseriesReport,
  getSummary
};
