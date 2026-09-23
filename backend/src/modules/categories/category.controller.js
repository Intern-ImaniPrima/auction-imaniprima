const { successResponse } = require('../../utils/api-response');
const categoryService = require('./category.service');

async function create(req, res, next) {
  try {
    const data = await categoryService.create(req.auth, req.body);

    return successResponse(res, {
      statusCode: 201,
      message: 'Category created successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function list(req, res, next) {
  try {
    const data = await categoryService.list(req.query, req.auth);

    return successResponse(res, {
      message: 'Categories retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getById(req, res, next) {
  try {
    const data = await categoryService.getById(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Category retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function update(req, res, next) {
  try {
    const data = await categoryService.update(req.params.id, req.auth, req.body);

    return successResponse(res, {
      message: 'Category updated successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function archive(req, res, next) {
  try {
    const data = await categoryService.archive(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Category archived successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listAttributes(req, res, next) {
  try {
    const data = await categoryService.listAttributes(req.params.categoryId, req.auth);

    return successResponse(res, {
      message: 'Category attributes retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function createAttribute(req, res, next) {
  try {
    const data = await categoryService.createAttribute(req.params.categoryId, req.auth, req.body);

    return successResponse(res, {
      statusCode: 201,
      message: 'Category attribute created successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function updateAttribute(req, res, next) {
  try {
    const data = await categoryService.updateAttribute(
      req.params.categoryId,
      req.params.attributeId,
      req.auth,
      req.body
    );

    return successResponse(res, {
      message: 'Category attribute updated successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function removeAttribute(req, res, next) {
  try {
    const data = await categoryService.removeAttribute(
      req.params.categoryId,
      req.params.attributeId,
      req.auth
    );

    return successResponse(res, {
      message: 'Category attribute removed successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  archive,
  create,
  createAttribute,
  getById,
  list,
  listAttributes,
  removeAttribute,
  update,
  updateAttribute
};
