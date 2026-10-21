const auditLogService = require('../modules/audit-logs/audit-log.service');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ENTITY_TYPES = {
  assets: 'ASSET',
  auctions: 'AUCTION',
  auth: 'AUTH',
  availabilities: 'AVAILABILITY',
  bids: 'BID',
  chat: 'CHAT',
  notifications: 'NOTIFICATION',
  orders: 'ORDER',
  payments: 'PAYMENT',
  rentals: 'RENTAL_ORDER',
  'service-requests': 'SERVICE_REQUEST',
  users: 'USER',
  verifications: 'VERIFICATION_REQUEST',
  wallet: 'WALLET'
};

function getPathSegments(req) {
  const pathname = req.originalUrl.split('?')[0];
  const segments = pathname.split('/').filter(Boolean);
  const apiIndex = segments.findIndex((segment, index) => segment === 'api' && segments[index + 1] === 'v1');

  return apiIndex >= 0 ? segments.slice(apiIndex + 2) : segments;
}

function shouldAudit(req, res) {
  if (process.env.NODE_ENV === 'test' && process.env.AUDIT_LOG_IN_TESTS_ENABLED !== 'true') {
    return false;
  }

  if (!['POST', 'PATCH', 'DELETE'].includes(req.method)) {
    return false;
  }

  if (res.statusCode >= 400) {
    return false;
  }

  const segments = getPathSegments(req);
  return !['audit-logs', 'health'].includes(segments[0]);
}

function resolveEntityType(segments) {
  const resource = segments.find((segment) => ENTITY_TYPES[segment]);
  return ENTITY_TYPES[resource] || 'SYSTEM';
}

function toActionSegment(value) {
  return value.replaceAll('-', '_').toUpperCase();
}

function resolveAction(req, segments) {
  const [resource, , nestedResource] = segments;
  const lastSegment = segments[segments.length - 1];

  if (resource === 'auth' && segments[1]) {
    return `AUTH_${toActionSegment(segments.slice(1).join('_'))}`;
  }

  if (resource === 'wallet' && segments[1] === 'top-ups') {
    return 'WALLET_TOP_UP';
  }

  if (resource === 'notifications' && lastSegment === 'read-all') {
    return 'NOTIFICATION_READ_ALL';
  }

  if (nestedResource === 'availabilities' && req.method === 'POST') {
    return 'AVAILABILITY_CREATE';
  }

  if (lastSegment && !UUID_PATTERN.test(lastSegment) && !ENTITY_TYPES[lastSegment]) {
    return `${resolveEntityType(segments)}_${toActionSegment(lastSegment)}`;
  }

  if (req.method === 'POST') {
    return `${resolveEntityType(segments)}_CREATE`;
  }

  if (req.method === 'PATCH') {
    return `${resolveEntityType(segments)}_UPDATE`;
  }

  return `${resolveEntityType(segments)}_${req.method}`;
}

function findUuid(segments) {
  return segments.find((segment) => UUID_PATTERN.test(segment)) || null;
}

function extractEntityId(req, responseBody, segments) {
  const data = responseBody?.data;

  if (data?.id) {
    return data.id;
  }

  if (data?.user?.id) {
    return data.user.id;
  }

  if (req.params?.id) {
    return req.params.id;
  }

  return findUuid(segments);
}

function resolveActorId(req, responseBody) {
  return req.auth?.userId || responseBody?.data?.user?.id || null;
}

function resolveActorRole(req, responseBody) {
  const roles = req.auth?.roles || responseBody?.data?.user?.roles || [];
  return roles[0] || null;
}

function buildMetadata(req, responseBody, idempotencyReplayed = false) {
  return auditLogService.sanitizeValue({
    requestId: req.id || null,
    idempotencyReplayed,
    method: req.method,
    path: req.originalUrl.split('?')[0],
    requestBody: getPathSegments(req)[0] === 'chat' ? { ...req.body, body: undefined } : req.body,
    responseMessage: responseBody?.message || null
  });
}

function auditMiddleware(req, res, next) {
  const originalJson = res.json.bind(res);

  res.json = (body) => {
    res.locals.responseBody = body;
    return originalJson(body);
  };

  res.on('finish', () => {
    if (!shouldAudit(req, res)) {
      return;
    }

    const segments = getPathSegments(req);
    const action = resolveAction(req, segments);

    auditLogService.createSafely({
      actorId: resolveActorId(req, res.locals.responseBody),
      actorRole: resolveActorRole(req, res.locals.responseBody),
      action: res.locals.idempotencyReplayed ? `${action}_REPLAYED` : action,
      entityType: resolveEntityType(segments),
      entityId: extractEntityId(req, res.locals.responseBody, segments),
      statusCode: res.statusCode,
      ipAddress: req.ip,
      userAgent: req.get('user-agent') || null,
      metadata: buildMetadata(req, res.locals.responseBody, Boolean(res.locals.idempotencyReplayed))
    });
  });

  return next();
}

module.exports = auditMiddleware;
