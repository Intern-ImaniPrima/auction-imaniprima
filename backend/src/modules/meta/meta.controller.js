const { API_CAPABILITIES, API_ENDPOINTS, CONTRACT_VERSION } = require('../../contracts/api-contract');
const { buildOpenApiDocument } = require('../../contracts/openapi');
const { successResponse } = require('../../utils/api-response');
const { getSwaggerUiHtml } = require('./meta-swagger-ui');

function getMetadata(req, res) {
  return successResponse(res, {
    message: 'API metadata retrieved successfully',
    data: {
      ...API_CAPABILITIES,
      endpointCount: API_ENDPOINTS.length,
      links: {
        contract: '/api/v1/meta/contract',
        openapi: '/api/v1/meta/openapi.json',
        swaggerUi: '/api/v1/meta/docs'
      }
    }
  });
}

function getContract(req, res) {
  return successResponse(res, {
    message: 'API contract retrieved successfully',
    data: {
      version: CONTRACT_VERSION,
      capabilities: API_CAPABILITIES,
      endpoints: API_ENDPOINTS
    }
  });
}

function getOpenApi(req, res) {
  return res.status(200).json(buildOpenApiDocument());
}

function getSwaggerUi(req, res) {
  return res.status(200).type('html').send(getSwaggerUiHtml());
}

module.exports = {
  getContract,
  getMetadata,
  getOpenApi,
  getSwaggerUi
};
