const { successResponse } = require('../../utils/api-response');
const attributeTypeService = require('./attribute-type.service');

async function list(req, res, next) {
  try {
    const data = await attributeTypeService.list(req.query);

    return successResponse(res, {
      message: 'Attribute types retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  list
};
