const crypto = require('crypto');

const prisma = require('../../config/prisma');
const HttpError = require('../../utils/http-error');

function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (!value || typeof value !== 'object') {
    return value;
  }

  return Object.keys(value)
    .sort()
    .reduce((result, key) => {
      if (value[key] !== undefined) {
        result[key] = canonicalize(value[key]);
      }

      return result;
    }, {});
}

function createRequestHash(payload) {
  return crypto.createHash('sha256').update(JSON.stringify(canonicalize(payload))).digest('hex');
}

function toJsonValue(value) {
  return JSON.parse(JSON.stringify(value));
}

function recordWhere(userId, operation, key) {
  return {
    userId_operation_key: {
      userId,
      operation,
      key
    }
  };
}

async function findExistingRecord(userId, operation, key) {
  return prisma.idempotencyRecord.findUnique({
    where: recordWhere(userId, operation, key)
  });
}

async function execute({ userId, operation, key, payload, handler }) {
  const requestHash = createRequestHash(payload);

  try {
    const data = await prisma.$transaction(async (tx) => {
      const record = await tx.idempotencyRecord.create({
        data: {
          userId,
          operation,
          key,
          requestHash
        }
      });

      const result = await handler(tx);

      await tx.idempotencyRecord.update({
        where: {
          id: record.id
        },
        data: {
          responseBody: toJsonValue(result)
        }
      });

      return result;
    });

    return {
      data,
      replayed: false
    };
  } catch (error) {
    if (error?.code !== 'P2002') {
      throw error;
    }

    const existingRecord = await findExistingRecord(userId, operation, key);

    if (!existingRecord) {
      throw error;
    }

    if (existingRecord.requestHash !== requestHash) {
      throw new HttpError(409, 'Idempotency key was already used with a different request');
    }

    if (existingRecord.responseBody === null || existingRecord.responseBody === undefined) {
      throw new HttpError(409, 'The original idempotent request is still processing');
    }

    return {
      data: existingRecord.responseBody,
      replayed: true
    };
  }
}

module.exports = {
  createRequestHash,
  execute
};
