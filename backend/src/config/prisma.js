const { PrismaClient } = require('@prisma/client');
const env = require('./env');

const log = env.nodeEnv === 'development' ? ['error', 'warn'] : env.nodeEnv === 'test' ? [] : ['error'];

const prisma = new PrismaClient({
  log,
  // Acquisition may queue briefly under concurrent actions; execution remains bounded separately.
  transactionOptions: { maxWait: 10000 }
});

module.exports = prisma;
