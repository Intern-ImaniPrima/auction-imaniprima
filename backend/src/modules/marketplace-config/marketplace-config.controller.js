const { successResponse } = require('../../utils/api-response');
const marketplaceConfigService = require('./marketplace-config.service');

async function get(req, res, next) {
  try {
    const data = await marketplaceConfigService.get();

    return successResponse(res, {
      message: 'Marketplace config retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function update(req, res, next) {
  try {
    const data = await marketplaceConfigService.update(req.auth, req.body);

    return successResponse(res, {
      message: 'Marketplace config updated successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  get,
  update
};
