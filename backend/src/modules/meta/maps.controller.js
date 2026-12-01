const maps = require('./maps.service');
const { successResponse } = require('../../utils/api-response');

const configuration = (req, res) =>
  successResponse(res, { message: 'Konfigurasi peta', data: maps.configuration() });
async function search(req, res, next) {
  try {
    return successResponse(res, { message: 'Hasil pencarian lokasi', data: await maps.search(req.query) });
  } catch (error) {
    return next(error);
  }
}
async function reverse(req, res, next) {
  try {
    return successResponse(res, { message: 'Alamat titik peta', data: await maps.reverse(req.query) });
  } catch (error) {
    return next(error);
  }
}
async function resolveLink(req, res, next) {
  try {
    return successResponse(res, {
      message: 'Titik dari tautan Maps',
      data: await maps.resolveLink(req.query)
    });
  } catch (error) {
    return next(error);
  }
}
module.exports = { configuration, search, reverse, resolveLink };
