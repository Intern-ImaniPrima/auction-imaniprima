const ROLES = require('../constants/roles');
const { API_PREFIX } = require('./route-mounts.constants');

const CONTRACT_VERSION = '1.0.0';

const AUTHENTICATION = Object.freeze({
  PUBLIC: 'PUBLIC',
  BEARER: 'BEARER',
  COOKIE: 'COOKIE'
});

const AUTHORIZATION = Object.freeze({
  PUBLIC: 'PUBLIC',
  AUTHENTICATED: 'AUTHENTICATED',
  ROLE: 'ROLE',
  RESOURCE_POLICY: 'RESOURCE_POLICY',
  ROLE_AND_RESOURCE_POLICY: 'ROLE_AND_RESOURCE_POLICY'
});

const PHASES = Object.freeze({
  CORE: 'CORE',
  SUPPORTING: 'SUPPORTING',
  EXPERIMENTAL: 'EXPERIMENTAL',
  OPERATIONS: 'OPERATIONS'
});

const SCOPES = Object.freeze({
  PHASE_1: 'PHASE_1',
  CORE_WITH_EXPERIMENTAL_FORWARD_SUBTYPE: 'CORE_WITH_EXPERIMENTAL_FORWARD_SUBTYPE',
  INTERNAL_OPERATIONS: 'INTERNAL_OPERATIONS'
});

const PUBLIC = Object.freeze({
  authentication: AUTHENTICATION.PUBLIC,
  authorization: AUTHORIZATION.PUBLIC
});
const ADMIN = Object.freeze({ roles: [ROLES.ADMIN] });
const BUYER = Object.freeze({ roles: [ROLES.BUYER] });
const SELLER = Object.freeze({ roles: [ROLES.VENDOR] });
const BUYER_OR_SELLER = Object.freeze({ roles: [ROLES.BUYER, ROLES.VENDOR] });
const SELLER_OR_ADMIN = Object.freeze({ roles: [ROLES.VENDOR, ROLES.ADMIN] });
const BUYER_OR_ADMIN_RESOURCE = Object.freeze({
  roles: [ROLES.BUYER, ROLES.ADMIN],
  authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY
});
const RESOURCE = Object.freeze({ authorization: AUTHORIZATION.RESOURCE_POLICY });

function joinPath(basePath, suffix) {
  return `${API_PREFIX}${basePath}${suffix === '/' ? '' : suffix}`;
}

function defineGroup(config, rows) {
  return rows.map(([method, suffix, operationId, summary, options = {}]) => {
    const authentication = options.authentication || config.authentication || AUTHENTICATION.BEARER;
    const roles = [...(options.roles || config.roles || [])];
    const authorization =
      options.authorization ||
      config.authorization ||
      (authentication === AUTHENTICATION.PUBLIC
        ? AUTHORIZATION.PUBLIC
        : roles.length > 0
          ? AUTHORIZATION.ROLE
          : AUTHORIZATION.AUTHENTICATED);

    return Object.freeze({
      method,
      path: joinPath(config.basePath, suffix),
      operationId,
      tag: config.tag,
      summary,
      authentication,
      authorization,
      roles: Object.freeze(roles),
      phase: options.phase || config.phase || PHASES.CORE,
      scope: options.scope || config.scope || SCOPES.PHASE_1,
      successStatus: options.successStatus || (method === 'POST' ? 201 : 200),
      idempotencyRequired: Boolean(options.idempotencyRequired),
      contentType: options.contentType || 'application/json',
      rawResponse: Boolean(options.rawResponse)
    });
  });
}

const API_ENDPOINTS = Object.freeze([
  ...defineGroup({ basePath: '/public', tag: 'Public Marketplace', ...PUBLIC }, [
    [
      'GET',
      '/catalog',
      'listPublicCatalog',
      'Browse published listings without private address or reservation data'
    ],
    ['GET', '/categories', 'listPublicCategories', 'Browse active public categories'],
    ['GET', '/listings/:assetId', 'getPublicListing', 'Read a published listing without private data'],
    ['GET', '/listings/:assetId/availabilities', 'getPublicCalendar', 'Read anonymous availability states'],
    ['GET', '/auctions', 'listPublicAuctions', 'Browse published open reverse auctions'],
    [
      'GET',
      '/auctions/:id',
      'getPublicAuction',
      'Read a published reverse request without bids or private address'
    ]
  ]),
  ...defineGroup({ basePath: '/tracking', tag: 'Simulated fleet tracking', phase: PHASES.SUPPORTING }, [
    ['GET', '/catalog', 'listApproximateTracking', 'Read opt-in approximate simulated positions'],
    ['GET', '/me', 'listOwnTracking', 'Read owned simulated tracking units and future assignments', SELLER],
    ['GET', '/admin', 'listAdminTracking', 'Read simulated units as admin', ADMIN],
    [
      'GET',
      '/orders/:targetType/:targetId/assignments',
      'listOrderAssignedTracking',
      'Read assigned unit names and history for the assigned Seller without coordinates',
      { ...SELLER, ...RESOURCE }
    ],
    [
      'GET',
      '/orders/:targetType/:targetId/units',
      'listOrderTrackingCandidates',
      'Read interval-eligible units for the assigned Seller without coordinates',
      { ...SELLER, ...RESOURCE }
    ],
    [
      'POST',
      '/units',
      'createTrackingUnit',
      'Create an owned simulated tracking unit',
      { ...SELLER, ...RESOURCE }
    ],
    [
      'PATCH',
      '/units/:id',
      'updateTrackingUnit',
      'Pause motion or control catalog visibility',
      { ...SELLER, ...RESOURCE }
    ],
    [
      'DELETE',
      '/units/:id',
      'retireTrackingUnit',
      'Retire an unused owned tracking unit',
      { ...SELLER, ...RESOURCE }
    ],
    [
      'PUT',
      '/units/:id/assignment',
      'assignTrackingUnit',
      'Assign a named unit to a paid matching order',
      { ...SELLER, ...RESOURCE }
    ],
    [
      'GET',
      '/orders/:targetType/:targetId',
      'readOrderTracking',
      'Read simulated positions within an authorized booking interval',
      RESOURCE
    ]
  ]),
  ...defineGroup(
    {
      basePath: '/inventory-pools',
      tag: 'Inventory pools',
      ...SELLER_OR_ADMIN,
      authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY
    },
    [
      ['GET', '/', 'listInventoryPools', 'List own physical supply pools'],
      ['POST', '/', 'createInventoryPool', 'Register a unique physical supply reference'],
      ['GET', '/:id', 'getInventoryPool', 'Read an owned inventory pool and its listings'],
      ['PATCH', '/:id', 'updateInventoryPool', 'Update pool name or synchronized stock'],
      [
        'POST',
        '/:id/listings',
        'linkInventoryPoolListing',
        'Link owned listing to shared physical stock',
        { successStatus: 200 }
      ]
    ]
  ),
  ...defineGroup(
    {
      basePath: '/assets/:id/maintenance',
      tag: 'Inventory maintenance',
      ...SELLER_OR_ADMIN,
      authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY
    },
    [
      ['GET', '/', 'listInventoryMaintenance', 'List private maintenance records'],
      ['POST', '/', 'createInventoryMaintenance', 'Reduce units temporarily with a deduplicated intent'],
      [
        'PATCH',
        '/:maintenanceId/cancel',
        'cancelInventoryMaintenance',
        'Release only this maintenance record'
      ]
    ]
  ),
  ...defineGroup({ basePath: '/members', tag: 'Members', phase: PHASES.SUPPORTING }, [
    [
      'GET',
      '/:id',
      'getMarketplaceMember',
      'View public marketplace identity and active Seller listings',
      RESOURCE
    ]
  ]),
  ...defineGroup(
    {
      basePath: '/chat',
      tag: 'Chat',
      phase: PHASES.SUPPORTING,
      ...BUYER_OR_SELLER,
      authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY
    },
    [
      ['GET', '/', 'listMyConversations', 'List participant-only conversations'],
      ['GET', '/unread-count', 'getMyChatUnreadCount', 'Count unread messages without fetching private text'],
      ['POST', '/', 'startConversation', 'Start or resume Buyer-Seller conversation'],
      ['GET', '/:id/messages', 'listChatMessages', 'Read participant-only messages'],
      ['POST', '/:id/messages', 'sendChatMessage', 'Send a deduplicated private text message'],
      ['PATCH', '/:id/read', 'readChatMessages', 'Mark received messages read through a known message'],
      ['PATCH', '/:id/block', 'blockChatConversation', 'Block or unblock own side of a conversation']
    ]
  ),
  ...defineGroup({ basePath: '/auth/mfa', tag: 'Authentication' }, [
    ['GET', '/', 'getMfaStatus', 'Get own multi-factor authentication status'],
    [
      'POST',
      '/setup',
      'setupMfa',
      'Start authenticator enrollment with password reauthentication',
      { successStatus: 200 }
    ],
    ['POST', '/confirm', 'confirmMfa', 'Confirm authenticator enrollment', { successStatus: 200 }],
    [
      'POST',
      '/disable',
      'disableMfa',
      'Disable optional authenticator after reauthentication',
      { successStatus: 200 }
    ],
    [
      'POST',
      '/recovery-codes',
      'regenerateMfaRecoveryCodes',
      'Replace single-use recovery codes after reauthentication',
      { successStatus: 200 }
    ]
  ]),
  ...defineGroup(
    {
      basePath: '/admin/dashboard',
      tag: 'Admin Dashboard',
      phase: PHASES.OPERATIONS,
      scope: SCOPES.INTERNAL_OPERATIONS,
      ...ADMIN
    },
    [
      [
        'GET',
        '/operations/auth-email-outbox/events',
        'listAuthEmailOutboxEvents',
        'List auth email outbox events'
      ],
      [
        'GET',
        '/operations/auth-email-outbox/metrics',
        'getAuthEmailOutboxMetrics',
        'Get auth email outbox metrics'
      ],
      ['GET', '/operations/storage/cleanup-runs', 'listStorageCleanupRuns', 'List storage cleanup runs'],
      [
        'POST',
        '/operations/storage/cleanup/dry-run',
        'dryRunStorageCleanup',
        'Preview storage cleanup candidates'
      ],
      [
        'POST',
        '/operations/storage/cleanup',
        'runStorageCleanup',
        'Run storage cleanup',
        { idempotencyRequired: true }
      ],
      ['GET', '/operations/storage', 'getStorageDiagnostics', 'Get storage integrity diagnostics'],
      ['GET', '/reports/finance-transactions', 'listAdminFinanceTransactions', 'List finance transactions'],
      ['GET', '/reports/payments', 'getAdminPaymentReport', 'Get payment report'],
      ['GET', '/reports/marketplace', 'getAdminMarketplaceReport', 'Get marketplace report'],
      ['GET', '/reports/timeseries', 'getAdminTimeseriesReport', 'Get marketplace time-series report'],
      ['GET', '/summary', 'getAdminDashboardSummary', 'Get admin dashboard summary']
    ]
  ),
  ...defineGroup(
    {
      basePath: '/audit-logs',
      tag: 'Audit Logs',
      phase: PHASES.SUPPORTING,
      ...ADMIN
    },
    [
      ['GET', '/', 'listAuditLogs', 'List audit logs'],
      ['GET', '/:id', 'getAuditLog', 'Get an audit log']
    ]
  ),
  ...defineGroup({ basePath: '/auth', tag: 'Authentication', ...PUBLIC }, [
    ['POST', '/register', 'registerAccount', 'Register a buyer or seller account', { successStatus: 201 }],
    ['POST', '/login', 'loginAccount', 'Log in to an account', { successStatus: 200 }],
    ['POST', '/refresh', 'refreshAccessToken', 'Refresh an access token', { successStatus: 200 }],
    ['POST', '/logout', 'logoutAccount', 'Revoke a refresh token', { successStatus: 200 }],
    [
      'POST',
      '/session',
      'resumeBrowserSession',
      'Restore a browser session using its HttpOnly refresh cookie',
      {
        successStatus: 200,
        authentication: AUTHENTICATION.COOKIE,
        authorization: AUTHORIZATION.AUTHENTICATED
      }
    ],
    [
      'POST',
      '/email-verification/request',
      'requestEmailVerification',
      'Request email verification',
      { successStatus: 200 }
    ],
    [
      'POST',
      '/email-verification/confirm',
      'confirmEmailVerification',
      'Confirm email verification',
      { successStatus: 200 }
    ],
    ['POST', '/password/forgot', 'requestPasswordReset', 'Request a password reset', { successStatus: 200 }],
    ['POST', '/password/reset', 'resetPassword', 'Reset an account password', { successStatus: 200 }],
    [
      'POST',
      '/password/change',
      'changePassword',
      'Change own password after verifying the current password',
      {
        successStatus: 200,
        authentication: AUTHENTICATION.BEARER,
        authorization: AUTHORIZATION.AUTHENTICATED
      }
    ]
  ]),
  ...defineGroup(
    {
      basePath: '/auctions',
      tag: 'Auctions',
      scope: SCOPES.CORE_WITH_EXPERIMENTAL_FORWARD_SUBTYPE
    },
    [
      ['POST', '/', 'createAuction', 'Create an auction', BUYER_OR_SELLER],
      ['GET', '/', 'listAuctions', 'List visible auctions'],
      ['GET', '/me', 'listMyAuctions', 'List auctions created by the current account'],
      [
        'GET',
        '/opportunities',
        'listSellerOpportunities',
        'List and match reverse-auction opportunities for the current seller',
        SELLER
      ],
      ['GET', '/:id', 'getAuction', 'Get an auction', RESOURCE],
      ['PATCH', '/:id', 'updateAuction', 'Update a draft auction', RESOURCE],
      ['PATCH', '/:id/publish', 'publishAuction', 'Publish an auction', RESOURCE],
      ['PATCH', '/:id/cancel', 'cancelAuction', 'Cancel an auction', RESOURCE],
      [
        'POST',
        '/:id/allocation-preview',
        'previewReverseAllocation',
        'Preview quantities and totals without reserving or paying',
        {
          roles: [ROLES.BUYER],
          authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY,
          successStatus: 200
        }
      ],
      [
        'POST',
        '/:id/allocations',
        'confirmReverseAllocation',
        'Award a multi-Seller allocation as one group awaiting a single payment',
        { roles: [ROLES.BUYER], authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY }
      ],
      [
        'PATCH',
        '/:id/select-winner',
        'selectReverseAuctionWinner',
        'Select a reverse auction winning bid',
        BUYER_OR_ADMIN_RESOURCE
      ],
      ['PATCH', '/:id/close', 'closeAuction', 'Close an auction', RESOURCE]
    ]
  ),
  ...defineGroup({ basePath: '/assets/:assetId/availabilities', tag: 'Availabilities' }, [
    ['POST', '/', 'createAvailability', 'Create a listing availability slot', SELLER],
    ['GET', '/', 'listAvailabilities', 'List listing availability slots'],
    ['PATCH', '/:availabilityId', 'updateAvailability', 'Update an availability slot', RESOURCE],
    ['PATCH', '/:availabilityId/cancel', 'cancelAvailability', 'Cancel an availability slot', RESOURCE]
  ]),
  ...defineGroup({ basePath: '/assets', tag: 'Listings' }, [
    ['POST', '/', 'createListing', 'Create a listing', SELLER],
    ['GET', '/', 'listListings', 'Browse and filter listings'],
    ['GET', '/me', 'listMyListings', 'List listings owned by the current seller', SELLER],
    [
      'POST',
      '/:id/media',
      'uploadListingImage',
      'Upload an image to a listing',
      { ...SELLER, contentType: 'multipart/form-data' }
    ],
    [
      'PATCH',
      '/:id/media/order',
      'reorderListingImages',
      'Reorder listing images and select the cover image',
      SELLER
    ],
    ['DELETE', '/:id/media/:mediaId', 'removeListingImage', 'Remove an image from a listing', SELLER],
    ['GET', '/:id', 'getListing', 'Get a listing'],
    ['PATCH', '/:id/submit', 'submitListing', 'Submit a listing for approval', SELLER],
    ['PATCH', '/:id/review', 'reviewListing', 'Approve or reject a listing', ADMIN],
    ['PATCH', '/:id/deactivate', 'deactivateListing', 'Deactivate a listing', SELLER_OR_ADMIN],
    ['PATCH', '/:id', 'updateListing', 'Update a listing', RESOURCE],
    ['PATCH', '/:id/archive', 'archiveListing', 'Archive a listing', RESOURCE]
  ]),
  ...defineGroup({ basePath: '/attribute-types', tag: 'Attribute Types', ...ADMIN }, [
    ['GET', '/', 'listAttributeTypes', 'List predefined attribute types']
  ]),
  ...defineGroup(
    {
      basePath: '/bids',
      tag: 'Bids',
      scope: SCOPES.CORE_WITH_EXPERIMENTAL_FORWARD_SUBTYPE
    },
    [
      ['POST', '/', 'createBid', 'Submit an auction bid', BUYER_OR_SELLER],
      [
        'GET',
        '/me',
        'listMyBids',
        'Search, filter, sort, and paginate bids submitted by the current account'
      ],
      ['GET', '/', 'listBids', 'List permitted auction bids', RESOURCE],
      ['GET', '/:id', 'getBid', 'Get a bid', RESOURCE],
      ['PATCH', '/:id/withdraw', 'withdrawBid', 'Withdraw an active bid', RESOURCE]
    ]
  ),
  ...defineGroup({ basePath: '/categories', tag: 'Categories' }, [
    ['POST', '/', 'createCategory', 'Create a marketplace category', ADMIN],
    ['GET', '/', 'listCategories', 'List marketplace categories'],
    [
      'POST',
      '/:categoryId/attributes',
      'createCategoryAttribute',
      'Assign an attribute slot to a category',
      ADMIN
    ],
    ['GET', '/:categoryId/attributes', 'listCategoryAttributes', 'List category attribute slots'],
    [
      'PATCH',
      '/:categoryId/attributes/:attributeId',
      'updateCategoryAttribute',
      'Update a category attribute slot',
      ADMIN
    ],
    [
      'DELETE',
      '/:categoryId/attributes/:attributeId',
      'deleteCategoryAttribute',
      'Remove a category attribute slot',
      ADMIN
    ],
    ['GET', '/:id', 'getCategory', 'Get a marketplace category'],
    ['PATCH', '/:id', 'updateCategory', 'Update a marketplace category', ADMIN],
    ['PATCH', '/:id/archive', 'archiveCategory', 'Archive a marketplace category', ADMIN]
  ]),
  ...defineGroup(
    {
      basePath: '/health',
      tag: 'Health',
      phase: PHASES.OPERATIONS,
      scope: SCOPES.INTERNAL_OPERATIONS,
      ...PUBLIC
    },
    [
      ['GET', '/', 'getLegacyHealth', 'Get backward-compatible health status'],
      ['GET', '/live', 'getLiveness', 'Get process liveness status'],
      ['GET', '/ready', 'getReadiness', 'Get dependency readiness status'],
      ['GET', '/db', 'getDatabaseHealth', 'Get database health status']
    ]
  ),
  ...defineGroup({ basePath: '/marketplace-config', tag: 'Marketplace Configuration', ...ADMIN }, [
    ['GET', '/', 'getMarketplaceConfig', 'Get marketplace policy configuration'],
    ['PATCH', '/', 'updateMarketplaceConfig', 'Update marketplace policy configuration']
  ]),
  ...defineGroup(
    {
      basePath: '/meta',
      tag: 'API Metadata',
      phase: PHASES.OPERATIONS,
      scope: SCOPES.INTERNAL_OPERATIONS,
      ...PUBLIC
    },
    [
      ['GET', '/', 'getApiMetadata', 'Get API and product capability metadata'],
      ['GET', '/regions/:level', 'listRegions', 'List Indonesian administrative regions by parent'],
      ['GET', '/maps/config', 'getMapsConfiguration', 'Get public map provider configuration'],
      ['GET', '/upload-policy', 'getUploadPolicy', 'Get public upload size and file count limits'],
      [
        'GET',
        '/booking-policy',
        'getBookingPolicy',
        'Get current account booking verification requirements',
        { authentication: AUTHENTICATION.BEARER, authorization: AUTHORIZATION.AUTHENTICATED }
      ],
      [
        'GET',
        '/maps/resolve-link',
        'resolveGoogleMapsLink',
        'Resolve a shared Google Maps point link',
        { authentication: AUTHENTICATION.BEARER, authorization: AUTHORIZATION.AUTHENTICATED }
      ],
      [
        'GET',
        '/maps/search',
        'searchMapPlaces',
        'Search places',
        { authentication: AUTHENTICATION.BEARER, authorization: AUTHORIZATION.AUTHENTICATED }
      ],
      [
        'GET',
        '/maps/reverse',
        'reverseMapPoint',
        'Resolve point to verified administrative address',
        { authentication: AUTHENTICATION.BEARER, authorization: AUTHORIZATION.AUTHENTICATED }
      ],
      ['GET', '/contract', 'getApiContract', 'Get the machine-readable endpoint contract'],
      [
        'GET',
        '/docs',
        'getSwaggerUi',
        'Open interactive API documentation',
        { contentType: 'text/html', rawResponse: true }
      ],
      ['GET', '/openapi.json', 'getOpenApiDocument', 'Get the OpenAPI document', { rawResponse: true }]
    ]
  ),
  ...defineGroup({ basePath: '/notifications', tag: 'Notifications', phase: PHASES.SUPPORTING }, [
    [
      'GET',
      '/outbox/metrics',
      'getNotificationOutboxMetrics',
      'Get notification outbox operational metrics',
      ADMIN
    ],
    ['GET', '/outbox/events', 'listNotificationOutboxEvents', 'List notification outbox events', ADMIN],
    [
      'POST',
      '/outbox/events/:id/retry',
      'retryNotificationOutboxEvent',
      'Retry a failed notification outbox event',
      ADMIN
    ],
    ['GET', '/me', 'listMyNotifications', 'List current account notifications'],
    ['GET', '/', 'listNotifications', 'List all notifications', ADMIN],
    ['PATCH', '/read-all', 'markAllNotificationsRead', 'Mark all current account notifications as read'],
    ['PATCH', '/:id/read', 'markNotificationRead', 'Mark a notification as read', RESOURCE]
  ]),
  ...defineGroup({ basePath: '/order-groups', tag: 'Auction Orders' }, [
    ['GET', '/:id', 'getOrderGroup', 'Get a multi-Seller order group', BUYER_OR_ADMIN_RESOURCE],
    [
      'POST',
      '/:id/payments',
      'payOrderGroup',
      'Pay every order in a multi-Seller group with one simulated wallet debit',
      { ...BUYER, authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY, idempotencyRequired: true }
    ],
    [
      'POST',
      '/:id/mark-as-paid',
      'markOrderGroupPaid',
      'Mark every order in a multi-Seller group as paid',
      { ...ADMIN, idempotencyRequired: true }
    ],
    [
      'PATCH',
      '/:id/cancel',
      'cancelOrderGroup',
      'Cancel an unpaid multi-Seller group and release every reservation',
      BUYER_OR_ADMIN_RESOURCE
    ]
  ]),
  ...defineGroup({ basePath: '/orders', tag: 'Auction Orders' }, [
    [
      'GET',
      '/me/workspace',
      'getMyOrderWorkspace',
      'Search, filter, sort, and paginate current account auction and rental orders'
    ],
    ['GET', '/me', 'listMyAuctionOrders', 'List current account auction orders'],
    ['GET', '/', 'listAuctionOrders', 'List all auction orders', ADMIN],
    ['GET', '/:id/evidence', 'listAuctionOrderEvidence', 'List auction order fulfillment evidence', RESOURCE],
    [
      'POST',
      '/:id/evidence',
      'uploadAuctionOrderEvidence',
      'Upload auction order fulfillment evidence',
      {
        ...SELLER_OR_ADMIN,
        authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY,
        contentType: 'multipart/form-data'
      }
    ],
    [
      'GET',
      '/:id/evidence/:evidenceId/download',
      'downloadAuctionOrderEvidence',
      'Download auction order fulfillment evidence',
      { ...RESOURCE, rawResponse: true }
    ],
    [
      'DELETE',
      '/:id/evidence/:evidenceId',
      'removeAuctionOrderEvidence',
      'Remove auction order fulfillment evidence before completion',
      { ...SELLER_OR_ADMIN, authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY }
    ],
    [
      'GET',
      '/:id/change-requests',
      'listAuctionOrderChangeRequests',
      'List schedule change requests for a Reverse order',
      RESOURCE
    ],
    [
      'POST',
      '/:id/change-requests',
      'proposeAuctionOrderChange',
      'Buyer or seller proposes a new schedule and package price for a paid Reverse order before it starts',
      { ...BUYER_OR_SELLER, authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY }
    ],
    [
      'PATCH',
      '/:id/change-requests/:requestId/accept',
      'acceptAuctionOrderChange',
      'The other party accepts; the reservation moves and the price difference is settled atomically',
      { ...BUYER_OR_SELLER, authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY }
    ],
    [
      'PATCH',
      '/:id/change-requests/:requestId/reject',
      'rejectAuctionOrderChange',
      'The other party rejects a schedule change; the original order stays',
      { ...BUYER_OR_SELLER, authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY }
    ],
    [
      'PATCH',
      '/:id/change-requests/:requestId/withdraw',
      'withdrawAuctionOrderChange',
      'The proposer withdraws a pending schedule change',
      { ...BUYER_OR_SELLER, authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY }
    ],
    ['GET', '/:id/timeline', 'listAuctionOrderTimeline', 'List an auction order timeline', RESOURCE],
    ['GET', '/:id', 'getAuctionOrder', 'Get an auction order', RESOURCE],
    [
      'PATCH',
      '/:id/acknowledge',
      'acknowledgeReverseOrder',
      'Assigned seller acknowledges readiness for a paid reverse order without a second approval',
      { ...SELLER, authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY }
    ],
    ['PATCH', '/:id/cancel', 'cancelAuctionOrder', 'Cancel a pending or confirmed auction order', RESOURCE],
    [
      'PATCH',
      '/:id/complete',
      'completeAuctionOrder',
      'Complete a confirmed auction order with a fulfillment note after its scheduled end; admins may override the schedule',
      { ...SELLER_OR_ADMIN, authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY }
    ]
  ]),
  ...defineGroup({ basePath: '/payments', tag: 'Simulated Payments' }, [
    [
      'POST',
      '/',
      'createSimulatedPayment',
      'Pay an order using simulated wallet funds',
      { ...BUYER, idempotencyRequired: true }
    ],
    [
      'POST',
      '/mark-as-paid',
      'markPaymentAsPaid',
      'Mark an order as paid through admin simulation',
      { ...ADMIN, idempotencyRequired: true }
    ],
    ['GET', '/me', 'listMyPayments', 'List current account payments'],
    ['GET', '/', 'listPayments', 'List all payments', ADMIN],
    [
      'GET',
      '/receipts/:targetType/:targetId',
      'getPaymentReceipt',
      'Get an immutable simulated payment receipt',
      RESOURCE
    ],
    ['GET', '/:id', 'getPayment', 'Get a payment', RESOURCE]
  ]),
  ...defineGroup({ basePath: '/rentals', tag: 'Direct Booking' }, [
    ['POST', '/', 'createRentalBooking', 'Book all or part of an available listing slot', BUYER],
    [
      'GET',
      '/catalog',
      'listRentalCatalog',
      'Browse paginated rental listings with availability, search, filters, sorting, and facets',
      BUYER
    ],
    ['GET', '/available-slots', 'listAvailableRentalSlots', 'Browse available rental slots'],
    ['GET', '/me', 'listMyRentalBookings', 'List current account rental bookings'],
    ['GET', '/', 'listRentalBookings', 'List all rental bookings', ADMIN],
    ['GET', '/:id/evidence', 'listRentalEvidence', 'List rental fulfillment evidence', RESOURCE],
    [
      'POST',
      '/:id/evidence',
      'uploadRentalEvidence',
      'Upload rental fulfillment evidence',
      {
        ...SELLER_OR_ADMIN,
        authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY,
        contentType: 'multipart/form-data'
      }
    ],
    [
      'GET',
      '/:id/evidence/:evidenceId/download',
      'downloadRentalEvidence',
      'Download rental fulfillment evidence',
      { ...RESOURCE, rawResponse: true }
    ],
    [
      'DELETE',
      '/:id/evidence/:evidenceId',
      'removeRentalEvidence',
      'Remove rental fulfillment evidence before completion',
      { ...SELLER_OR_ADMIN, authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY }
    ],
    [
      'GET',
      '/:id/change-requests',
      'listRentalChangeRequests',
      'List schedule change requests for a rental booking',
      RESOURCE
    ],
    [
      'POST',
      '/:id/change-requests',
      'proposeRentalChange',
      'Buyer or seller proposes a new schedule for a paid rental before it starts; the order is unchanged until the other party accepts',
      { ...BUYER_OR_SELLER, authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY }
    ],
    [
      'PATCH',
      '/:id/change-requests/:requestId/accept',
      'acceptRentalChange',
      'The other party accepts a schedule change; the reservation moves and the price difference is settled atomically',
      { ...BUYER_OR_SELLER, authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY }
    ],
    [
      'PATCH',
      '/:id/change-requests/:requestId/reject',
      'rejectRentalChange',
      'The other party rejects a schedule change; the original order stays',
      { ...BUYER_OR_SELLER, authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY }
    ],
    [
      'PATCH',
      '/:id/change-requests/:requestId/withdraw',
      'withdrawRentalChange',
      'The proposer withdraws a pending schedule change',
      { ...BUYER_OR_SELLER, authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY }
    ],
    ['GET', '/:id/timeline', 'listRentalTimeline', 'List a rental booking timeline', RESOURCE],
    ['GET', '/:id', 'getRentalBooking', 'Get a rental booking', RESOURCE],
    ['PATCH', '/:id/cancel', 'cancelRentalBooking', 'Cancel a pending or confirmed rental booking', RESOURCE],
    [
      'PATCH',
      '/:id/acknowledge',
      'acknowledgeRentalBooking',
      'Assigned seller confirms readiness for a paid rental; repeated requests do not duplicate events',
      { ...SELLER, authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY }
    ],
    [
      'PATCH',
      '/:id/complete',
      'completeRentalBooking',
      'Complete a confirmed rental booking with a fulfillment note after its scheduled end; admins may override the schedule',
      { ...SELLER_OR_ADMIN, authorization: AUTHORIZATION.ROLE_AND_RESOURCE_POLICY }
    ]
  ]),
  ...defineGroup({ basePath: '/service-requests', tag: 'Job Requests' }, [
    ['POST', '/', 'createJobRequest', 'Create a reverse-auction job request', BUYER],
    [
      'GET',
      '/me/workspace',
      'listMyJobRequestWorkspace',
      'List and filter the current buyer request workspace',
      BUYER
    ],
    ['GET', '/me', 'listMyJobRequests', 'List job requests owned by the current buyer', BUYER],
    ['GET', '/', 'listOpenJobRequests', 'List job requests visible to sellers and admins', SELLER_OR_ADMIN],
    ['GET', '/:id', 'getJobRequest', 'Get a job request', RESOURCE],
    ['PATCH', '/:id', 'updateJobRequest', 'Update a draft job request', RESOURCE],
    ['PATCH', '/:id/open', 'openJobRequest', 'Open a job request', RESOURCE],
    [
      'PATCH',
      '/:id/cancel',
      'cancelJobRequest',
      'Cancel a draft, open, or active-auction job request',
      RESOURCE
    ]
  ]),
  ...defineGroup({ basePath: '/users', tag: 'Users', phase: PHASES.SUPPORTING }, [
    ['GET', '/me', 'getCurrentUser', 'Get the current account profile'],
    ['PATCH', '/me', 'updateCurrentUser', 'Update the current account profile'],
    ['GET', '/', 'listUsers', 'List accounts', ADMIN],
    ['GET', '/:id/activity', 'getUserActivity', 'Get account activity summary', ADMIN],
    ['GET', '/:id/audit-logs', 'listUserAuditLogs', 'List audit logs for an account', ADMIN],
    ['GET', '/:id', 'getUser', 'Get an account', ADMIN],
    ['PATCH', '/:id/status', 'updateUserStatus', 'Update account status', ADMIN],
    ['PATCH', '/:id/roles', 'updateUserRoles', 'Update account roles', ADMIN]
  ]),
  ...defineGroup({ basePath: '/verifications', tag: 'KYC and KYB' }, [
    ['POST', '/', 'submitVerification', 'Legacy verification URL submission (returns 410)'],
    [
      'POST',
      '/upload',
      'uploadVerificationDocument',
      'Upload a primary verification document and optional typed attachments',
      { contentType: 'multipart/form-data' }
    ],
    ['GET', '/me', 'listMyVerifications', 'List current account verification requests'],
    ['GET', '/', 'listVerifications', 'List verification requests', ADMIN],
    [
      'GET',
      '/:id/document',
      'downloadVerificationDocument',
      'Download a permitted verification document',
      RESOURCE
    ],
    [
      'GET',
      '/:id/documents/:attachmentId',
      'downloadVerificationAttachment',
      'Download a permitted verification attachment',
      RESOURCE
    ],
    ['PATCH', '/:id/review', 'reviewVerification', 'Approve or reject a verification request', ADMIN]
  ]),
  ...defineGroup({ basePath: '/wallet', tag: 'Wallet Simulation', phase: PHASES.SUPPORTING }, [
    ['GET', '/me', 'getMyWallet', 'Get the current account simulated wallet'],
    ['POST', '/top-ups', 'topUpWallet', 'Create a simulated wallet top-up', { idempotencyRequired: true }],
    [
      'GET',
      '/transactions/all',
      'listAllWalletTransactions',
      'List all simulated wallet transactions',
      ADMIN
    ],
    ['GET', '/transactions', 'listMyWalletTransactions', 'List current account wallet transactions']
  ])
]);

const API_CAPABILITIES = Object.freeze({
  product: 'Generic Rental and Reverse-Auction Marketplace Engine',
  apiVersion: 'v1',
  contractVersion: CONTRACT_VERSION,
  frozenAt: '2026-07-15',
  primaryMechanisms: Object.freeze({
    directBooking: Object.freeze({
      status: 'SUPPORTED',
      selectionModel: 'PREDEFINED_AVAILABILITY_SLOT',
      doubleBookingProtection: true,
      confirmationTrigger: 'SIMULATED_PAYMENT',
      manualConfirmationEndpoint: false
    }),
    reverseAuction: Object.freeze({
      status: 'SUPPORTED',
      winnerSelection: 'EXPLICIT_BUYER_SELECTION',
      bidOrdering: 'LOWEST_PRICE_FIRST',
      winningAssetScheduleLock: true,
      multiSellerAllocation: Object.freeze({
        status: 'PREVIEW_ONLY',
        maxSelections: 20,
        canConfirm: false,
        atomicAward: false,
        groupPayment: false
      })
    })
  }),
  experimentalMechanisms: Object.freeze({
    forwardAuction: Object.freeze({
      status: 'EXPERIMENTAL',
      expandWithoutReconfirmation: false
    })
  }),
  marketplaceConfiguration: Object.freeze({
    genericCategories: true,
    predefinedAttributeTypes: true,
    configurableListingApproval: true,
    configurableSellerKyb: true,
    configurableBuyerKycAndThreshold: true
  }),
  identity: Object.freeze({
    accountTypes: Object.freeze([ROLES.BUYER, ROLES.VENDOR, ROLES.ADMIN]),
    sellerTechnicalAlias: ROLES.VENDOR,
    buyerAndSellerUseSeparateAccounts: true
  }),
  accountEmailDelivery: Object.freeze({
    transactionalOutbox: true,
    deliveryGuarantee: 'AT_LEAST_ONCE',
    tokenAtRestEncryption: 'AES_256_GCM',
    failedEventAdminRetry: false,
    failedEventRecovery: 'REQUEST_FRESH_LINK',
    adminDashboardMonitoring: true,
    recipientEmailMaskedForAdmin: true
  }),
  payments: Object.freeze({
    realPaymentGateway: false,
    supportedSimulationModes: Object.freeze(['WALLET', 'MARK_AS_PAID']),
    idempotencyHeader: 'Idempotency-Key',
    immutableReceipts: true,
    receiptAudience: Object.freeze([ROLES.BUYER, ROLES.VENDOR, ROLES.ADMIN])
  }),
  realtimeNotifications: Object.freeze({
    transactionalOutbox: true,
    deliveryGuarantee: 'AT_LEAST_ONCE',
    failedEventAdminRetry: true,
    adminDashboardMonitoring: true,
    configurableBacklogThresholds: true
  }),
  conventions: Object.freeze({
    requestIdHeader: 'X-Request-Id',
    authentication: 'JWT_BEARER',
    successEnvelope: Object.freeze(['success', 'message', 'data']),
    errorEnvelope: Object.freeze(['success', 'message', 'errors', 'requestId'])
  }),
  outOfScope: Object.freeze([
    'REAL_PAYMENT_GATEWAY',
    'PHYSICAL_GOODS_OWNERSHIP_AUCTION',
    'RECURRING_BOOKINGS',
    'DISPUTE_AND_REFUND_WORKFLOW',
    'MULTI_TENANT_DATABASE_ISOLATION'
  ])
});

module.exports = {
  API_CAPABILITIES,
  API_ENDPOINTS,
  AUTHENTICATION,
  AUTHORIZATION,
  CONTRACT_VERSION,
  PHASES,
  SCOPES
};
