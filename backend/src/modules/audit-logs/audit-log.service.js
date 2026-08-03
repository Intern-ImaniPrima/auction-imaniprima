const prisma = require('../../config/prisma');
const HttpError = require('../../utils/http-error');
const logger = require('../../utils/logger');
const { auditLogInclude, serializeAuditLog } = require('./audit-log.serializer');

const SENSITIVE_KEYS = new Set([
  'accessToken',
  'authorization',
  'documentNumber',
  'password',
  'passwordHash',
  'refreshToken',
  'token'
]);

function sanitizeValue(value) {
  if (Array.isArray(value)) {
    return value.map(sanitizeValue);
  }

  if (!value || typeof value !== 'object') {
    return value;
  }

  return Object.entries(value).reduce((result, [key, entryValue]) => {
    if (SENSITIVE_KEYS.has(key)) {
      result[key] = '[REDACTED]';
      return result;
    }

    result[key] = sanitizeValue(entryValue);
    return result;
  }, {});
}

function buildFilters(query) {
  const where = {};

  if (query.action) {
    where.action = query.action;
  }

  if (query.actorId) {
    where.actorId = query.actorId;
  }

  if (query.entityType) {
    where.entityType = query.entityType;
  }

  if (query.entityId) {
    where.entityId = query.entityId;
  }

  if (query.from || query.to) {
    where.createdAt = {};

    if (query.from) {
      where.createdAt.gte = query.from;
    }

    if (query.to) {
      where.createdAt.lte = query.to;
    }
  }

  return where;
}

async function create(payload, client = prisma) {
  const auditLog = await client.auditLog.create({
    data: {
      actorId: payload.actorId || null,
      actorRole: payload.actorRole || null,
      action: payload.action,
      entityType: payload.entityType || null,
      entityId: payload.entityId || null,
      statusCode: payload.statusCode || null,
      ipAddress: payload.ipAddress || null,
      userAgent: payload.userAgent || null,
      metadata: payload.metadata ? sanitizeValue(payload.metadata) : undefined
    },
    include: auditLogInclude
  });

  return serializeAuditLog(auditLog);
}

async function createSafely(payload, client = prisma) {
  try {
    return await create(payload, client);
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') {
      logger.error('audit_log_write_failed', {
        error: logger.serializeError(error)
      });
    }

    return null;
  }
}

async function list(query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = buildFilters(query);

  const [total, auditLogs] = await prisma.$transaction([
    prisma.auditLog.count({
      where
    }),
    prisma.auditLog.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: auditLogInclude
    })
  ]);

  return {
    items: auditLogs.map(serializeAuditLog),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function getById(id) {
  const auditLog = await prisma.auditLog.findUnique({
    where: {
      id
    },
    include: auditLogInclude
  });

  if (!auditLog) {
    throw new HttpError(404, 'Audit log not found');
  }

  return serializeAuditLog(auditLog);
}

module.exports = {
  create,
  createSafely,
  getById,
  list,
  sanitizeValue
};
