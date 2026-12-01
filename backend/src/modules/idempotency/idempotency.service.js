const crypto = require('crypto');

const prisma = require('../../config/prisma');
const { Prisma } = require('@prisma/client');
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
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(canonicalize(payload)))
    .digest('hex');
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

function resolveExistingRecord(existingRecord, requestHash) {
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

async function claim({ userId, operation, key, payload }) {
  const requestHash = createRequestHash(payload);

  try {
    const record = await prisma.idempotencyRecord.create({
      data: {
        userId,
        operation,
        key,
        requestHash
      }
    });

    return {
      recordId: record.id,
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

    return resolveExistingRecord(existingRecord, requestHash);
  }
}

async function complete(recordId, data) {
  await prisma.idempotencyRecord.update({
    where: { id: recordId },
    data: {
      responseBody: toJsonValue(data)
    }
  });

  return data;
}

// Only the owner of a failed external operation may release its unfinished claim.
// Never use this after an ambiguous success or for transaction-backed money movement.
async function releaseClaim(recordId) {
  return prisma.idempotencyRecord.deleteMany({
    where: { id: recordId, responseBody: { equals: Prisma.DbNull } }
  });
}

async function execute({ userId, operation, key, payload, handler }) {
  const requestHash = createRequestHash(payload);

  try {
    const data = await prisma.$transaction(
      async (tx) => {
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
      },
      { maxWait: 10000 }
    );

    return {
      data,
      replayed: false
    };
  } catch (error) {
    // A saturated pool can refuse before a transaction starts; nothing was committed.
    if (error?.code === 'P2028' && error.meta?.error === 'Unable to start a transaction in the given time.') {
      throw new HttpError(
        503,
        'Transaksi sedang ramai. Tunggu sebentar lalu coba lagi dengan permintaan yang sama.'
      );
    }
    if (error?.code !== 'P2002') {
      throw error;
    }

    const existingRecord = await findExistingRecord(userId, operation, key);

    if (!existingRecord) {
      throw error;
    }

    return resolveExistingRecord(existingRecord, requestHash);
  }
}

module.exports = {
  claim,
  complete,
  releaseClaim,
  createRequestHash,
  execute
};
