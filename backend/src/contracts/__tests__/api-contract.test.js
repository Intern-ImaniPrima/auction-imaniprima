const ROLES = require('../../constants/roles');
const {
  API_CAPABILITIES,
  API_ENDPOINTS,
  AUTHENTICATION,
  AUTHORIZATION,
  PHASES,
  SCOPES
} = require('../api-contract');
const { buildOpenApiDocument, toOpenApiPath } = require('../openapi');
const { listMountedEndpoints } = require('../route-introspection');
const { API_PREFIX, routeMounts } = require('../route-mounts');

function endpointKey(endpoint) {
  return `${endpoint.method} ${endpoint.path}`;
}

describe('API contract', () => {
  it('matches every mounted Express endpoint exactly', () => {
    const mounted = listMountedEndpoints(API_PREFIX, routeMounts).map(endpointKey).sort();
    const contracted = API_ENDPOINTS.map(endpointKey).sort();

    expect(contracted).toEqual(mounted);
  });

  it('matches authentication, roles, and idempotency middleware', () => {
    const mountedByKey = new Map(
      listMountedEndpoints(API_PREFIX, routeMounts).map((endpoint) => [endpointKey(endpoint), endpoint])
    );

    for (const endpoint of API_ENDPOINTS) {
      const mounted = mountedByKey.get(endpointKey(endpoint));

      expect(mounted.authentication).toBe(endpoint.authentication);
      expect([...mounted.roles].sort()).toEqual([...endpoint.roles].sort());
      expect(mounted.idempotencyRequired).toBe(endpoint.idempotencyRequired);
    }
  });

  it('uses unique endpoint keys and operation ids', () => {
    const endpointKeys = API_ENDPOINTS.map(endpointKey);
    const operationIds = API_ENDPOINTS.map((endpoint) => endpoint.operationId);

    expect(new Set(endpointKeys).size).toBe(endpointKeys.length);
    expect(new Set(operationIds).size).toBe(operationIds.length);
  });

  it('only declares supported policy metadata', () => {
    const validRoles = new Set(Object.values(ROLES));
    const validAuthentication = new Set(Object.values(AUTHENTICATION));
    const validAuthorization = new Set(Object.values(AUTHORIZATION));
    const validPhases = new Set(Object.values(PHASES));
    const validScopes = new Set(Object.values(SCOPES));

    for (const endpoint of API_ENDPOINTS) {
      expect(validAuthentication.has(endpoint.authentication)).toBe(true);
      expect(validAuthorization.has(endpoint.authorization)).toBe(true);
      expect(validPhases.has(endpoint.phase)).toBe(true);
      expect(validScopes.has(endpoint.scope)).toBe(true);
      expect(endpoint.roles.every((role) => validRoles.has(role))).toBe(true);

      if (endpoint.authentication === AUTHENTICATION.PUBLIC) {
        expect(endpoint.roles).toEqual([]);
        expect(endpoint.authorization).toBe(AUTHORIZATION.PUBLIC);
      }
    }
  });

  it('freezes phase-1 product decisions used by the frontend', () => {
    expect(API_CAPABILITIES.primaryMechanisms.directBooking.status).toBe('SUPPORTED');
    expect(API_CAPABILITIES.primaryMechanisms.directBooking.confirmationTrigger).toBe('SIMULATED_PAYMENT');
    expect(API_CAPABILITIES.primaryMechanisms.directBooking.manualConfirmationEndpoint).toBe(false);
    expect(API_ENDPOINTS.some((endpoint) => endpoint.operationId === 'confirmRentalBooking')).toBe(false);
    expect(API_CAPABILITIES.primaryMechanisms.reverseAuction.winnerSelection).toBe(
      'EXPLICIT_BUYER_SELECTION'
    );
    expect(API_CAPABILITIES.experimentalMechanisms.forwardAuction.status).toBe('EXPERIMENTAL');
    expect(API_CAPABILITIES.payments.realPaymentGateway).toBe(false);
    expect(API_CAPABILITIES.payments.immutableReceipts).toBe(true);
    expect(API_CAPABILITIES.identity.buyerAndSellerUseSeparateAccounts).toBe(true);
    expect(API_CAPABILITIES.accountEmailDelivery.transactionalOutbox).toBe(true);
    expect(API_CAPABILITIES.accountEmailDelivery.tokenAtRestEncryption).toBe('AES_256_GCM');
    expect(API_CAPABILITIES.accountEmailDelivery.failedEventAdminRetry).toBe(false);
    expect(API_CAPABILITIES.accountEmailDelivery.failedEventRecovery).toBe('REQUEST_FRESH_LINK');
    expect(API_CAPABILITIES.accountEmailDelivery.recipientEmailMaskedForAdmin).toBe(true);
    expect(API_CAPABILITIES.realtimeNotifications.transactionalOutbox).toBe(true);
    expect(API_CAPABILITIES.realtimeNotifications.deliveryGuarantee).toBe('AT_LEAST_ONCE');
    expect(API_CAPABILITIES.realtimeNotifications.failedEventAdminRetry).toBe(true);
    expect(API_CAPABILITIES.realtimeNotifications.adminDashboardMonitoring).toBe(true);
    expect(API_CAPABILITIES.realtimeNotifications.configurableBacklogThresholds).toBe(true);
  });

  it('requires idempotency for every protected mutation', () => {
    const requiredEndpoints = [
      'POST /api/v1/admin/dashboard/operations/storage/cleanup',
      'POST /api/v1/order-groups/:id/mark-as-paid',
      'POST /api/v1/order-groups/:id/payments',
      'POST /api/v1/payments',
      'POST /api/v1/payments/mark-as-paid',
      'POST /api/v1/wallet/top-ups'
    ];
    const idempotentEndpoints = API_ENDPOINTS.filter((endpoint) => endpoint.idempotencyRequired).map(
      endpointKey
    );

    expect(idempotentEndpoints.sort()).toEqual(requiredEndpoints.sort());
  });
  it('declares allocation as Buyer-only read-only preview, not completed group checkout', () => {
    expect(
      API_ENDPOINTS.find((endpoint) => endpoint.operationId === 'previewReverseAllocation')
    ).toMatchObject({
      method: 'POST',
      roles: [ROLES.BUYER],
      successStatus: 200,
      idempotencyRequired: false,
      authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY
    });
    expect(API_CAPABILITIES.primaryMechanisms.reverseAuction.multiSellerAllocation).toEqual({
      status: 'PREVIEW_ONLY',
      maxSelections: 20,
      canConfirm: false,
      atomicAward: false,
      groupPayment: false
    });
  });

  it('generates one OpenAPI operation for every contract endpoint', () => {
    const document = buildOpenApiDocument();
    const operations = API_ENDPOINTS.map(
      (endpoint) => document.paths[toOpenApiPath(endpoint.path)][endpoint.method.toLowerCase()]
    );

    expect(document.openapi).toBe('3.1.0');
    expect(operations).toHaveLength(API_ENDPOINTS.length);
    expect(operations.every(Boolean)).toBe(true);
    expect(document.paths['/payments/receipts/{targetType}/{targetId}'].get.parameters).toEqual([
      expect.objectContaining({
        name: 'targetType',
        schema: {
          type: 'string',
          enum: ['AUCTION_ORDER', 'RENTAL_ORDER']
        }
      }),
      expect.objectContaining({
        name: 'targetId',
        schema: {
          type: 'string',
          format: 'uuid'
        }
      })
    ]);
  });
});
