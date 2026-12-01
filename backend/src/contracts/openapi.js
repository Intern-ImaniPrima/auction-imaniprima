const { API_ENDPOINTS, AUTHENTICATION, CONTRACT_VERSION } = require('./api-contract');
const { PAYMENT_TARGET_TYPES } = require('../constants/payments');
const { API_PREFIX } = require('./route-mounts.constants');

function toOpenApiPath(path) {
  const relativePath = path.slice(API_PREFIX.length) || '/';
  return relativePath.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

function getPathParameters(path) {
  return [...path.matchAll(/:([A-Za-z0-9_]+)/g)].map((match) => {
    const name = match[1];

    return {
      name,
      in: 'path',
      required: true,
      schema:
        name === 'level'
          ? { type: 'string', enum: ['provinces', 'regencies', 'districts', 'villages'] }
          : name === 'targetType'
            ? {
                type: 'string',
                enum: Object.values(PAYMENT_TARGET_TYPES)
              }
            : {
                type: 'string',
                format: 'uuid'
              }
    };
  });
}

function buildSuccessResponse(endpoint) {
  if (endpoint.rawResponse) {
    return {
      description: 'Successful response',
      content: {
        'application/json': {
          schema: {
            type: 'object'
          }
        }
      }
    };
  }

  return {
    description: 'Successful response',
    content: {
      'application/json': {
        schema: {
          $ref: '#/components/schemas/SuccessEnvelope'
        }
      }
    }
  };
}

function buildOperation(endpoint) {
  const parameters = getPathParameters(endpoint.path);
  if (endpoint.path.endsWith('/meta/maps/resolve-link'))
    parameters.push({
      name: 'url',
      in: 'query',
      required: true,
      schema: { type: 'string', maxLength: 2000 }
    });
  if (endpoint.path.endsWith('/meta/maps/search')) {
    parameters.push({
      name: 'query',
      in: 'query',
      required: true,
      schema: { type: 'string', minLength: 3, maxLength: 200 }
    });
  }
  if (endpoint.path.endsWith('/meta/maps/reverse')) {
    parameters.push(
      {
        name: 'latitude',
        in: 'query',
        required: true,
        schema: { type: 'number', minimum: -90, maximum: 90 }
      },
      {
        name: 'longitude',
        in: 'query',
        required: true,
        schema: { type: 'number', minimum: -180, maximum: 180 }
      }
    );
  }
  if (endpoint.path.endsWith('/meta/regions/:level')) {
    parameters.push({
      name: 'parent',
      in: 'query',
      required: false,
      schema: { type: 'string' },
      description: 'Parent region code; omit for provinces.'
    });
  }
  if (endpoint.authentication === AUTHENTICATION.COOKIE) {
    parameters.push({
      name: 'X-Session-Transport',
      in: 'header',
      required: true,
      description: 'Browser cookie transport; an explicitly allowed Origin and JSON body are also required.',
      schema: { type: 'string', enum: ['cookie'] }
    });
  }

  if (endpoint.idempotencyRequired) {
    parameters.push({
      name: 'Idempotency-Key',
      in: 'header',
      required: true,
      description: 'Unique key used to replay the original result safely.',
      schema: {
        type: 'string',
        minLength: 8,
        maxLength: 128
      }
    });
  }

  return {
    operationId: endpoint.operationId,
    summary: endpoint.summary,
    tags: [endpoint.tag],
    security:
      endpoint.authentication === AUTHENTICATION.PUBLIC
        ? []
        : endpoint.authentication === AUTHENTICATION.COOKIE
          ? [{ browserSession: [] }]
          : [{ bearerAuth: [] }],
    parameters,
    responses: {
      [endpoint.successStatus]: buildSuccessResponse(endpoint),
      400: {
        $ref: '#/components/responses/BadRequest'
      },
      401: {
        $ref: '#/components/responses/Unauthorized'
      },
      403: {
        $ref: '#/components/responses/Forbidden'
      },
      409: {
        $ref: '#/components/responses/Conflict'
      },
      429: {
        $ref: '#/components/responses/TooManyRequests'
      }
    },
    'x-authentication': endpoint.authentication,
    'x-authorization': endpoint.authorization,
    'x-roles': endpoint.roles,
    'x-phase': endpoint.phase,
    'x-product-scope': endpoint.scope,
    'x-idempotency-required': endpoint.idempotencyRequired,
    'x-request-content-type': endpoint.contentType,
    'x-runtime-validation': 'ZOD'
  };
}

function buildPaths() {
  const paths = {};

  for (const endpoint of API_ENDPOINTS) {
    const path = toOpenApiPath(endpoint.path);
    paths[path] ||= {};
    paths[path][endpoint.method.toLowerCase()] = buildOperation(endpoint);
  }

  return paths;
}

function createErrorResponse(description) {
  return {
    description,
    content: {
      'application/json': {
        schema: {
          $ref: '#/components/schemas/ErrorEnvelope'
        }
      }
    }
  };
}

function buildOpenApiDocument() {
  const tags = [...new Set(API_ENDPOINTS.map((endpoint) => endpoint.tag))].sort().map((name) => ({ name }));

  return {
    openapi: '3.1.0',
    info: {
      title: 'Imani Prima Marketplace API',
      version: CONTRACT_VERSION,
      description:
        'Backend contract for the generic direct-booking and reverse-auction marketplace prototype.'
    },
    servers: [
      {
        url: API_PREFIX,
        description: 'Current API version'
      }
    ],
    tags,
    paths: buildPaths(),
    components: {
      securitySchemes: {
        browserSession: {
          type: 'apiKey',
          in: 'cookie',
          name: '__Host-auction_refresh',
          description:
            'Production HttpOnly cookie; loopback HTTP uses auction_refresh_session. Browser requests require an allowed Origin and X-Session-Transport: cookie.'
        },
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT'
        }
      },
      schemas: {
        SuccessEnvelope: {
          type: 'object',
          required: ['success', 'message', 'data'],
          properties: {
            success: {
              type: 'boolean',
              const: true
            },
            message: {
              type: 'string'
            },
            data: {}
          }
        },
        ErrorEnvelope: {
          type: 'object',
          required: ['success', 'message'],
          properties: {
            success: {
              type: 'boolean',
              const: false
            },
            message: {
              type: 'string'
            },
            errors: {
              type: ['array', 'null'],
              items: {
                type: 'object'
              }
            },
            requestId: {
              type: ['string', 'null']
            }
          }
        }
      },
      responses: {
        BadRequest: createErrorResponse('Invalid request'),
        Unauthorized: createErrorResponse('Authentication required'),
        Forbidden: createErrorResponse('Operation not permitted'),
        Conflict: createErrorResponse('Business state conflict'),
        TooManyRequests: createErrorResponse('Rate limit exceeded')
      }
    }
  };
}

module.exports = {
  buildOpenApiDocument,
  toOpenApiPath
};
