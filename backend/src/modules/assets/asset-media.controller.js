const { successResponse } = require('../../utils/api-response');
const assetMediaService = require('./asset-media.service');

async function upload(req, res, next) {
  try {
    const data = await assetMediaService.upload(req.params.id, req.auth, req.user, req.file);

    return successResponse(res, {
      statusCode: 201,
      message: 'Listing image uploaded successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function remove(req, res, next) {
  try {
    const data = await assetMediaService.remove(req.params.id, req.params.mediaId, req.auth, req.user);

    return successResponse(res, {
      message: 'Listing image removed successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function reorder(req, res, next) {
  try {
    const data = await assetMediaService.reorder(req.params.id, req.body.mediaIds, req.auth, req.user);

    return successResponse(res, {
      message: 'Listing images reordered successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  remove,
  reorder,
  upload
};
