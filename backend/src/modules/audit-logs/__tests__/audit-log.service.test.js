jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  auditLog: {
    count: jest.fn(),
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn()
  }
}));

const prisma = require('../../../config/prisma');
const auditLogService = require('../audit-log.service');

const auditLog = {
  id: '11111111-1111-4111-8111-111111111111',
  actorId: '22222222-2222-4222-8222-222222222222',
  actorRole: 'ADMIN',
  action: 'PAYMENT_CREATE',
  entityType: 'PAYMENT',
  entityId: '33333333-3333-4333-8333-333333333333',
  statusCode: 201,
  ipAddress: '127.0.0.1',
  userAgent: 'supertest',
  metadata: {
    requestBody: {
      password: '[REDACTED]'
    }
  },
  createdAt: new Date('2026-07-08T00:00:00.000Z'),
  actor: {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Admin',
    email: 'admin@example.com',
    verificationStatus: 'VERIFIED'
  }
};

describe('Audit log service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('creates an audit log with redacted sensitive metadata', async () => {
    prisma.auditLog.create.mockResolvedValue(auditLog);

    const result = await auditLogService.create({
      actorId: auditLog.actorId,
      actorRole: 'ADMIN',
      action: 'AUTH_LOGIN',
      entityType: 'AUTH',
      entityId: auditLog.actorId,
      statusCode: 200,
      ipAddress: '127.0.0.1',
      userAgent: 'supertest',
      metadata: {
        requestBody: {
          email: 'admin@example.com',
          password: 'secret',
          refreshToken: 'refresh-token'
        }
      }
    });

    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'AUTH_LOGIN',
          metadata: {
            requestBody: {
              email: 'admin@example.com',
              password: '[REDACTED]',
              refreshToken: '[REDACTED]'
            }
          }
        })
      })
    );
    expect(result.id).toBe(auditLog.id);
  });

  it('lists audit logs with filters and pagination metadata', async () => {
    prisma.auditLog.count.mockReturnValue({ operation: 'count' });
    prisma.auditLog.findMany.mockReturnValue({ operation: 'findMany' });
    prisma.$transaction.mockResolvedValue([1, [auditLog]]);

    const result = await auditLogService.list({
      page: 2,
      limit: 10,
      action: 'PAYMENT_CREATE',
      entityType: 'PAYMENT'
    });

    expect(prisma.auditLog.count).toHaveBeenCalledWith({
      where: {
        action: 'PAYMENT_CREATE',
        entityType: 'PAYMENT'
      }
    });
    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 10,
        take: 10
      })
    );
    expect(result.meta.total).toBe(1);
    expect(result.items[0].action).toBe('PAYMENT_CREATE');
  });

  it('throws not found when audit log id does not exist', async () => {
    prisma.auditLog.findUnique.mockResolvedValue(null);

    await expect(auditLogService.getById('11111111-1111-4111-8111-111111111111')).rejects.toMatchObject({
      statusCode: 404,
      message: 'Audit log not found'
    });
  });
});
