jest.mock('../../../realtime/socket', () => ({
  disconnectUser: jest.fn()
}));

jest.mock('../../../config/prisma', () => ({
  $queryRaw: jest.fn(),
  $transaction: jest.fn(),
  user: {
    count: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn()
  },
  refreshToken: {
    updateMany: jest.fn()
  },
  role: {
    findMany: jest.fn()
  },
  userRole: {
    createMany: jest.fn(),
    deleteMany: jest.fn()
  },
  asset: {
    count: jest.fn()
  },
  bid: {
    count: jest.fn()
  },
  serviceRequest: {
    count: jest.fn()
  },
  order: {
    count: jest.fn()
  },
  rentalOrder: {
    count: jest.fn()
  },
  payment: {
    count: jest.fn()
  },
  walletTransaction: {
    count: jest.fn()
  },
  verificationRequest: {
    count: jest.fn()
  },
  notification: {
    count: jest.fn()
  },
  auditLog: {
    count: jest.fn(),
    findMany: jest.fn()
  }
}));

const prisma = require('../../../config/prisma');
const { disconnectUser } = require('../../../realtime/socket');
const ROLES = require('../../../constants/roles');
const { USER_STATUSES, USER_VERIFICATION_STATUSES } = require('../../../constants/users');
const userService = require('../user.service');

const adminId = '11111111-1111-4111-8111-111111111111';
const buyerId = '22222222-2222-4222-8222-222222222222';

const adminAuth = {
  userId: adminId,
  roles: [ROLES.ADMIN]
};

const buyerAuth = {
  userId: buyerId,
  roles: [ROLES.BUYER]
};

function createRole(name) {
  return {
    role: {
      name
    }
  };
}

function createUser(overrides = {}) {
  return {
    id: buyerId,
    name: 'Buyer User',
    email: 'buyer@example.com',
    phone: '+6281234567890',
    emailVerifiedAt: new Date('2026-07-01T00:00:00.000Z'),
    verificationStatus: USER_VERIFICATION_STATUSES.UNVERIFIED,
    status: USER_STATUSES.ACTIVE,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    roles: [createRole(ROLES.BUYER)],
    ...overrides
  };
}

function createAuditLog(overrides = {}) {
  return {
    id: '99999999-9999-4999-8999-999999999999',
    actorId: buyerId,
    actorRole: ROLES.BUYER,
    action: 'USER_ROLES',
    entityType: 'USER',
    entityId: buyerId,
    statusCode: 200,
    ipAddress: '127.0.0.1',
    userAgent: 'jest',
    metadata: {
      responseMessage: 'User roles updated successfully'
    },
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    actor: {
      id: buyerId,
      name: 'Buyer User',
      email: 'buyer@example.com',
      verificationStatus: USER_VERIFICATION_STATUSES.UNVERIFIED
    },
    ...overrides
  };
}

describe('User service', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation(async (arg) => {
      if (typeof arg === 'function') {
        return arg(prisma);
      }

      return Promise.all(arg);
    });
  });

  it('lists users with admin filters', async () => {
    prisma.user.count.mockResolvedValue(1);
    prisma.user.findMany.mockResolvedValue([
      createUser({
        roles: [createRole(ROLES.VENDOR)],
        verificationStatus: USER_VERIFICATION_STATUSES.VERIFIED
      })
    ]);

    const result = await userService.list({
      role: ROLES.VENDOR,
      status: USER_STATUSES.ACTIVE,
      verificationStatus: USER_VERIFICATION_STATUSES.VERIFIED,
      search: 'vendor',
      page: 1,
      limit: 20
    });

    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: USER_STATUSES.ACTIVE,
          verificationStatus: USER_VERIFICATION_STATUSES.VERIFIED,
          roles: {
            some: {
              role: {
                name: ROLES.VENDOR
              }
            }
          },
          OR: expect.any(Array)
        })
      })
    );
    expect(result.items).toHaveLength(1);
    expect(result.items[0].roles).toEqual([ROLES.VENDOR]);
  });

  it('retrieves current user profile', async () => {
    prisma.user.findUnique.mockResolvedValue(createUser());

    const result = await userService.getMe(buyerAuth);

    expect(prisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: buyerId
        }
      })
    );
    expect(result.id).toBe(buyerId);
  });

  it('throws 404 when user detail is not found', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(userService.getById(buyerId)).rejects.toMatchObject({
      statusCode: 404,
      message: 'User not found'
    });
  });

  it('updates current user profile', async () => {
    prisma.user.update.mockResolvedValue(
      createUser({
        name: 'Updated Buyer',
        phone: null
      })
    );

    const result = await userService.updateMe(buyerAuth, {
      name: 'Updated Buyer',
      phone: null
    });

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: buyerId
        },
        data: {
          name: 'Updated Buyer',
          phone: null
        }
      })
    );
    expect(result.name).toBe('Updated Buyer');
    expect(result.phone).toBeNull();
  });

  it('returns user activity summary for admin dashboards', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: buyerId
    });
    prisma.asset.count.mockReturnValue(2);
    prisma.bid.count.mockReturnValue(3);
    prisma.serviceRequest.count.mockReturnValue(4);
    prisma.order.count.mockReturnValueOnce(5).mockReturnValueOnce(6);
    prisma.rentalOrder.count.mockReturnValueOnce(7).mockReturnValueOnce(8);
    prisma.payment.count.mockReturnValue(9);
    prisma.walletTransaction.count.mockReturnValue(10);
    prisma.verificationRequest.count.mockReturnValue(11);
    prisma.notification.count.mockReturnValue(12);
    prisma.auditLog.count.mockReturnValue(13);

    const result = await userService.getActivitySummary(buyerId);

    expect(prisma.asset.count).toHaveBeenCalledWith({
      where: {
        ownerId: buyerId
      }
    });
    expect(prisma.notification.count).toHaveBeenCalledWith({
      where: {
        userId: buyerId,
        readAt: null
      }
    });
    expect(result).toEqual({
      userId: buyerId,
      assets: {
        owned: 2
      },
      auctions: {
        bidsSubmitted: 3,
        ordersAsBuyer: 5,
        ordersAsVendor: 6
      },
      rentals: {
        ordersAsBuyer: 7,
        ordersAsVendor: 8
      },
      serviceRequests: {
        created: 4
      },
      wallet: {
        payments: 9,
        transactions: 10
      },
      verification: {
        requests: 11
      },
      notifications: {
        unread: 12
      },
      audit: {
        actions: 13
      }
    });
  });

  it('lists audit logs related to user as actor or entity', async () => {
    const from = new Date('2026-07-01T00:00:00.000Z');
    const to = new Date('2026-07-02T00:00:00.000Z');
    prisma.user.findUnique.mockResolvedValue({
      id: buyerId
    });
    prisma.auditLog.count.mockResolvedValue(1);
    prisma.auditLog.findMany.mockResolvedValue([createAuditLog()]);

    const result = await userService.listAuditLogs(buyerId, {
      relation: 'all',
      action: 'USER_ROLES',
      from,
      to,
      page: 2,
      limit: 5
    });

    expect(prisma.auditLog.count).toHaveBeenCalledWith({
      where: {
        OR: [
          {
            actorId: buyerId
          },
          {
            entityType: 'USER',
            entityId: buyerId
          }
        ],
        action: 'USER_ROLES',
        createdAt: {
          gte: from,
          lte: to
        }
      }
    });
    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 5,
        take: 5,
        include: expect.any(Object)
      })
    );
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      id: '99999999-9999-4999-8999-999999999999',
      action: 'USER_ROLES',
      entityType: 'USER',
      entityId: buyerId
    });
    expect(result.meta).toEqual({
      page: 2,
      limit: 5,
      total: 1,
      totalPages: 1
    });
  });

  it('lists audit logs related to user entity only', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: buyerId
    });
    prisma.auditLog.count.mockResolvedValue(1);
    prisma.auditLog.findMany.mockResolvedValue([createAuditLog()]);

    await userService.listAuditLogs(buyerId, {
      relation: 'entity',
      page: 1,
      limit: 20
    });

    expect(prisma.auditLog.count).toHaveBeenCalledWith({
      where: {
        entityType: 'USER',
        entityId: buyerId
      }
    });
  });

  it('updates user status for admin operations', async () => {
    prisma.user.findUnique.mockImplementation(async ({ where }) =>
      where.id === adminId ? createUser({ id: adminId, roles: [createRole(ROLES.ADMIN)] }) : createUser()
    );
    prisma.user.update.mockResolvedValue(
      createUser({
        status: USER_STATUSES.SUSPENDED
      })
    );

    const result = await userService.updateStatus(buyerId, adminAuth, {
      status: USER_STATUSES.SUSPENDED
    });

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: buyerId
        },
        data: {
          status: USER_STATUSES.SUSPENDED
        }
      })
    );
    expect(result.status).toBe(USER_STATUSES.SUSPENDED);
  });

  it('prevents admin from deactivating their own account', async () => {
    prisma.user.findUnique.mockResolvedValue(
      createUser({
        id: adminId,
        roles: [createRole(ROLES.ADMIN)]
      })
    );

    await expect(
      userService.updateStatus(adminId, adminAuth, {
        status: USER_STATUSES.SUSPENDED
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Admin cannot deactivate their own account'
    });

    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('updates user roles transactionally for admin operations', async () => {
    prisma.user.findUnique.mockImplementation(async ({ where }) =>
      where.id === adminId
        ? createUser({ id: adminId, roles: [createRole(ROLES.ADMIN)] })
        : createUser({ roles: [createRole(ROLES.VENDOR)] })
    );
    prisma.role.findMany.mockResolvedValue([
      {
        id: '44444444-4444-4444-8444-444444444444',
        name: ROLES.VENDOR
      }
    ]);
    prisma.userRole.deleteMany.mockResolvedValue({ count: 1 });
    prisma.userRole.createMany.mockResolvedValue({ count: 1 });

    const result = await userService.updateRoles(buyerId, adminAuth, {
      roles: [ROLES.VENDOR]
    });

    expect(prisma.userRole.deleteMany).toHaveBeenCalledWith({
      where: {
        userId: buyerId
      }
    });
    expect(prisma.userRole.createMany).toHaveBeenCalledWith({
      data: [
        {
          userId: buyerId,
          roleId: '44444444-4444-4444-8444-444444444444'
        }
      ]
    });
    expect(result.roles).toEqual([ROLES.VENDOR]);
  });

  it('rejects merged Buyer and Seller roles before changing an account', async () => {
    await expect(
      userService.updateRoles(buyerId, adminAuth, { roles: [ROLES.BUYER, ROLES.VENDOR] })
    ).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('akun terpisah') });
    expect(prisma.userRole.deleteMany).not.toHaveBeenCalled();
    expect(prisma.userRole.createMany).not.toHaveBeenCalled();
  });

  it('prevents admin from updating their own roles', async () => {
    prisma.user.findUnique.mockResolvedValue(
      createUser({
        id: adminId,
        roles: [createRole(ROLES.ADMIN)]
      })
    );

    await expect(
      userService.updateRoles(adminId, adminAuth, {
        roles: [ROLES.BUYER]
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Admin cannot update their own roles'
    });

    expect(prisma.role.findMany).not.toHaveBeenCalled();
    expect(prisma.userRole.deleteMany).not.toHaveBeenCalled();
  });

  it('revokes refresh tokens and disconnects live sockets when suspending or changing roles', async () => {
    prisma.user.findUnique.mockImplementation(async ({ where }) =>
      where.id === adminId ? createUser({ id: adminId, roles: [createRole(ROLES.ADMIN)] }) : createUser()
    );
    prisma.user.update.mockResolvedValue(createUser({ status: USER_STATUSES.SUSPENDED }));
    prisma.refreshToken.updateMany.mockResolvedValue({ count: 2 });

    await userService.updateStatus(buyerId, adminAuth, { status: USER_STATUSES.SUSPENDED });

    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: buyerId, revokedAt: null },
      data: { revokedAt: expect.any(Date) }
    });
    expect(disconnectUser).toHaveBeenCalledWith(buyerId);

    jest.clearAllMocks();
    prisma.user.findUnique.mockImplementation(async ({ where }) =>
      where.id === adminId
        ? createUser({ id: adminId, roles: [createRole(ROLES.ADMIN)] })
        : createUser({ roles: [createRole(ROLES.VENDOR)] })
    );
    prisma.role.findMany.mockResolvedValue([{ id: 'role-vendor', name: ROLES.VENDOR }]);
    prisma.userRole.deleteMany.mockResolvedValue({ count: 1 });
    prisma.userRole.createMany.mockResolvedValue({ count: 1 });
    prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });

    await userService.updateRoles(buyerId, adminAuth, { roles: [ROLES.VENDOR] });

    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: buyerId, revokedAt: null },
      data: { revokedAt: expect.any(Date) }
    });
    expect(disconnectUser).toHaveBeenCalledWith(buyerId);
  });

  it('rejects role updates when configured roles are missing', async () => {
    prisma.user.findUnique.mockResolvedValue(createUser());
    prisma.role.findMany.mockResolvedValue([]);

    await expect(
      userService.updateRoles(buyerId, adminAuth, {
        roles: [ROLES.VENDOR]
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'One or more roles are not configured'
    });

    expect(prisma.userRole.deleteMany).not.toHaveBeenCalled();
  });
});
