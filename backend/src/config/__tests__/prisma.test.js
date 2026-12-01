jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn() }));
jest.mock('../env', () => ({ nodeEnv: 'test' }));
const { PrismaClient } = require('@prisma/client');

describe('Shared Prisma transaction acquisition policy', () => {
  it('bounds acquisition separately without relaxing isolation or execution timeout', () => {
    require('../prisma');
    expect(PrismaClient).toHaveBeenCalledWith({ log: [], transactionOptions: { maxWait: 10000 } });
    expect(PrismaClient.mock.calls[0][0].transactionOptions).not.toHaveProperty('timeout');
    expect(PrismaClient.mock.calls[0][0].transactionOptions).not.toHaveProperty('isolationLevel');
  });
});
