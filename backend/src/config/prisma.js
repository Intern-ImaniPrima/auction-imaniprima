const { PrismaClient } = require('@prisma/client');
const env = require('./env');

const log =
  env.nodeEnv === 'development' ? ['error', 'warn'] : env.nodeEnv === 'test' ? [] : ['error'];

const prisma = new PrismaClient({
  log
});

module.exports = prisma;
