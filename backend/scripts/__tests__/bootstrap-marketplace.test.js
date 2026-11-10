jest.mock('../../src/modules/marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn()
}));
jest.mock('../../src/modules/audit-logs/audit-log.service', () => ({ create: jest.fn() }));
const { bootstrap } = require('../bootstrap-marketplace');
const audit = require('../../src/modules/audit-logs/audit-log.service');
let tx;
let client;
beforeEach(() => {
  jest.clearAllMocks();
  tx = {
    $executeRaw: jest.fn(),
    role: { upsert: jest.fn(), findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'admin-role' }) },
    attributeType: { upsert: jest.fn(async (args) => args.create) },
    user: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'user',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        roles: [{ role: { name: 'BUYER' } }]
      })
    },
    userRole: { findFirst: jest.fn().mockResolvedValue(null), deleteMany: jest.fn(), create: jest.fn() },
    refreshToken: { updateMany: jest.fn() }
  };
  client = { $transaction: jest.fn((fn) => fn(tx)) };
});
it('bootstraps only predefined foundation records, preserving existing configurations and creating no demo users', async () => {
  expect(await bootstrap(client)).toEqual({
    roles: 3,
    attributeTypes: 7,
    demoAccountsCreated: 0,
    firstAdminPromoted: false
  });
  expect(tx.role.upsert).toHaveBeenCalledTimes(3);
  expect(tx.attributeType.upsert).toHaveBeenCalledTimes(7);
  for (const [args] of tx.attributeType.upsert.mock.calls) expect(args.update).toEqual({});
  expect(tx.user.findUnique).not.toHaveBeenCalled();
});
it('refuses a registry type mismatch instead of silently rewriting configured data', async () => {
  tx.attributeType.upsert.mockResolvedValue({ valueType: 'JSON' });
  await expect(bootstrap(client)).rejects.toThrow('conflicts');
});
it('requires a verified, active dedicated account for the first Admin', async () => {
  tx.user.findUnique.mockResolvedValue({ id: 'user', status: 'ACTIVE', emailVerifiedAt: null });
  await expect(bootstrap(client, 'admin@example.test')).rejects.toThrow('email-verified');
  expect(tx.userRole.deleteMany).not.toHaveBeenCalled();
});
it('does not promote a Seller or bypass an existing Admin', async () => {
  tx.user.findUnique.mockResolvedValue({
    id: 'user',
    status: 'ACTIVE',
    emailVerifiedAt: new Date(),
    roles: [{ role: { name: 'VENDOR' } }]
  });
  await expect(bootstrap(client, 'admin@example.test')).rejects.toThrow('dedicated');
  tx.user.findUnique.mockResolvedValue({
    id: 'user',
    status: 'ACTIVE',
    emailVerifiedAt: new Date(),
    roles: [{ role: { name: 'BUYER' } }]
  });
  tx.userRole.findFirst.mockResolvedValue({ id: 'existing' });
  await expect(bootstrap(client, 'admin@example.test')).rejects.toThrow('already exists');
  expect(tx.userRole.deleteMany).not.toHaveBeenCalled();
});
it('serializes first-Admin bootstrap, revokes old sessions and records the operator action without impersonation', async () => {
  expect((await bootstrap(client, 'admin@example.test')).firstAdminPromoted).toBe(true);
  expect(tx.$executeRaw).toHaveBeenCalled();
  expect(tx.refreshToken.updateMany).toHaveBeenCalledWith({
    where: { userId: 'user', revokedAt: null },
    data: { revokedAt: expect.any(Date) }
  });
  expect(audit.create).toHaveBeenCalledWith(
    expect.objectContaining({ actorId: null, action: 'FIRST_ADMIN_BOOTSTRAPPED' }),
    tx
  );
});
it('rejects invalid email before opening a transaction', async () => {
  await expect(bootstrap(client, 'invalid')).rejects.toThrow('valid');
  expect(client.$transaction).not.toHaveBeenCalled();
});
