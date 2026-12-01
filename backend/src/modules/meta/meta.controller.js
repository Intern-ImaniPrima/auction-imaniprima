const { API_CAPABILITIES, API_ENDPOINTS, CONTRACT_VERSION } = require('../../contracts/api-contract');
const { buildOpenApiDocument } = require('../../contracts/openapi');
const { successResponse } = require('../../utils/api-response');
const { getSwaggerUiHtml } = require('./meta-swagger-ui');
const marketplaceConfigService = require('../marketplace-config/marketplace-config.service');
const env = require('../../config/env');

function getUploadPolicy(req, res) {
  return successResponse(res, {
    message: 'Batas unggahan',
    data: {
      verification: { maxSizeBytes: env.verificationMaxUploadSizeBytes },
      evidence: {
        maxSizeBytes: env.fulfillmentEvidenceMaxUploadSizeBytes,
        maxFiles: env.fulfillmentEvidenceMaxFiles
      },
      listing: { maxSizeBytes: env.listingMediaMaxUploadSizeBytes, maxFiles: env.listingMediaMaxFiles }
    }
  });
}

async function getBookingPolicy(req, res, next) {
  try {
    const config = await marketplaceConfigService.ensureConfig();
    return successResponse(res, {
      message: 'Ketentuan pemesanan',
      data: {
        userId: req.user.id,
        verificationStatus: req.user.verificationStatus,
        sellerKybRequired: config.sellerKybRequired,
        buyerKycRequired: config.buyerKycRequired,
        buyerKycThresholdAmount:
          config.buyerKycThresholdAmount == null ? null : Number(config.buyerKycThresholdAmount),
        listingApprovalRequired: config.listingApprovalRequired,
        paymentSimulationMode: config.paymentSimulationMode,
        defaultCurrency: config.defaultCurrency
      }
    });
  } catch (error) {
    return next(error);
  }
}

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
  getUploadPolicy,
  getBookingPolicy,
  getContract,
  getMetadata,
  getOpenApi,
  getSwaggerUi
};
