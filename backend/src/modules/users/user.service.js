const prisma = require('../../config/prisma');
const ROLES = require('../../constants/roles');
const { USER_STATUSES } = require('../../constants/users');
const { disconnectUser } = require('../../realtime/socket');
const HttpError = require('../../utils/http-error');
const { auditLogInclude, serializeAuditLog } = require('../audit-logs/audit-log.serializer');
const { serializeUser, userWithRolesInclude } = require('../auth/auth.serializer');

function buildUserFilters(query) {
  const where = {};

  if (query.status) {
    where.status = query.status;
  }

  if (query.verificationStatus) {
    where.verificationStatus = query.verificationStatus;
  }

  if (query.role) {
    where.roles = {
      some: {
        role: {
          name: query.role
        }
      }
    };
  }

  if (query.search) {
    where.OR = [
      {
        name: {
          contains: query.search,
          mode: 'insensitive'
        }
      },
      {
        email: {
          contains: query.search,
          mode: 'insensitive'
        }
      },
      {
        phone: {
          contains: query.search,
          mode: 'insensitive'
        }
      }
    ];
  }

  return where;
}

function buildUserAuditLogFilters(userId, query) {
  const where = {};
  const actorFilter = {
    actorId: userId
  };
  const entityFilter = {
    entityType: 'USER',
    entityId: userId
  };

  if (query.relation === 'actor') {
    Object.assign(where, actorFilter);
  } else if (query.relation === 'entity') {
    Object.assign(where, entityFilter);
  } else {
    where.OR = [actorFilter, entityFilter];
  }

  if (query.action) {
    where.action = query.action;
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

async function list(query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = buildUserFilters(query);

  const [total, users] = await prisma.$transaction([
    prisma.user.count({
      where
    }),
    prisma.user.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: userWithRolesInclude
    })
  ]);

  return {
    items: users.map(serializeUser),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function assertUserExists(id) {
  const user = await prisma.user.findUnique({
    where: {
      id
    },
    select: {
      id: true
    }
  });

  if (!user) {
    throw new HttpError(404, 'User not found');
  }

  return user;
}

async function getMe(auth) {
  return getById(auth.userId);
}

async function getById(id) {
  const user = await prisma.user.findUnique({
    where: {
      id
    },
    include: userWithRolesInclude
  });

  if (!user) {
    throw new HttpError(404, 'User not found');
  }

  return serializeUser(user);
}

async function updateMe(auth, payload) {
  const user = await prisma.user.update({
    where: {
      id: auth.userId
    },
    data: {
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(payload.phone !== undefined ? { phone: payload.phone || null } : {})
    },
    include: userWithRolesInclude
  });

  return serializeUser(user);
}

async function accountChange(id, auth, removesAdmin, operation) {
  return prisma.$transaction(async (tx) => {
    // All Admin status/role mutations share one lock, including mutually revoking requests.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('active-admin-account-changes'))::text`;
    const actor = await tx.user.findUnique({ where: { id: auth.userId }, include: userWithRolesInclude });
    if (
      !actor ||
      actor.status !== USER_STATUSES.ACTIVE ||
      !actor.roles.some((entry) => entry.role.name === ROLES.ADMIN)
    ) {
      throw new HttpError(403, 'Akses Admin tidak lagi aktif. Masuk kembali sebelum melanjutkan.');
    }
    const target = await tx.user.findUnique({ where: { id }, include: userWithRolesInclude });
    if (!target) throw new HttpError(404, 'User not found');
    if (
      removesAdmin &&
      target.status === USER_STATUSES.ACTIVE &&
      target.roles.some((entry) => entry.role.name === ROLES.ADMIN)
    ) {
      const remaining = await tx.user.count({
        where: {
          id: { not: id },
          status: USER_STATUSES.ACTIVE,
          roles: { some: { role: { name: ROLES.ADMIN } } }
        }
      });
      if (remaining < 1) throw new HttpError(409, 'Setidaknya satu akun Admin aktif harus dipertahankan.');
    }
    return operation(tx);
  });
}

async function revokeActiveSessions(tx, userId, now = new Date()) {
  if (typeof tx.refreshToken?.updateMany === 'function') {
    await tx.refreshToken.updateMany({
      where: {
        userId,
        revokedAt: null
      },
      data: {
        revokedAt: now
      }
    });
  }
}

async function updateStatus(id, auth, payload) {
  if (id === auth.userId && payload.status !== USER_STATUSES.ACTIVE) {
    throw new HttpError(409, 'Admin cannot deactivate their own account');
  }

  const shouldRevoke = payload.status !== USER_STATUSES.ACTIVE;
  const user = await accountChange(id, auth, shouldRevoke, async (tx) => {
    const updatedUser = await tx.user.update({
      where: {
        id
      },
      data: {
        status: payload.status
      },
      include: userWithRolesInclude
    });

    if (shouldRevoke) {
      await revokeActiveSessions(tx, id);
    }

    return updatedUser;
  });

  if (shouldRevoke) {
    disconnectUser(id);
  }

  return serializeUser(user);
}

async function updateRoles(id, auth, payload) {
  if (payload.roles.includes(ROLES.BUYER) && payload.roles.includes(ROLES.VENDOR)) {
    throw new HttpError(400, 'Buyer dan Seller harus menggunakan akun terpisah.');
  }
  const existingUser = await prisma.user.findUnique({
    where: {
      id
    },
    include: userWithRolesInclude
  });

  if (!existingUser) {
    throw new HttpError(404, 'User not found');
  }

  if (id === auth.userId) {
    throw new HttpError(409, 'Admin cannot update their own roles');
  }

  const roles = await prisma.role.findMany({
    where: {
      name: {
        in: payload.roles
      }
    }
  });

  if (roles.length !== payload.roles.length) {
    throw new HttpError(400, 'One or more roles are not configured');
  }

  const roleIdsByName = new Map(roles.map((role) => [role.name, role.id]));

  const user = await accountChange(id, auth, !payload.roles.includes(ROLES.ADMIN), async (tx) => {
    await tx.userRole.deleteMany({
      where: {
        userId: id
      }
    });

    await tx.userRole.createMany({
      data: payload.roles.map((roleName) => ({
        userId: id,
        roleId: roleIdsByName.get(roleName)
      }))
    });

    await revokeActiveSessions(tx, id);

    return tx.user.findUnique({
      where: {
        id
      },
      include: userWithRolesInclude
    });
  });

  if (!user) {
    throw new HttpError(404, 'User not found');
  }

  disconnectUser(id);

  return serializeUser(user);
}

async function getActivitySummary(id) {
  await assertUserExists(id);

  const [
    ownedAssets,
    submittedBids,
    serviceRequests,
    auctionOrdersAsBuyer,
    auctionOrdersAsVendor,
    rentalOrdersAsBuyer,
    rentalOrdersAsVendor,
    payments,
    walletTransactions,
    verificationRequests,
    unreadNotifications,
    auditLogs
  ] = await prisma.$transaction([
    prisma.asset.count({
      where: {
        ownerId: id
      }
    }),
    prisma.bid.count({
      where: {
        bidderId: id
      }
    }),
    prisma.serviceRequest.count({
      where: {
        buyerId: id
      }
    }),
    prisma.order.count({
      where: {
        buyerId: id
      }
    }),
    prisma.order.count({
      where: {
        vendorId: id
      }
    }),
    prisma.rentalOrder.count({
      where: {
        buyerId: id
      }
    }),
    prisma.rentalOrder.count({
      where: {
        vendorId: id
      }
    }),
    prisma.payment.count({
      where: {
        payerId: id
      }
    }),
    prisma.walletTransaction.count({
      where: {
        userId: id
      }
    }),
    prisma.verificationRequest.count({
      where: {
        userId: id
      }
    }),
    prisma.notification.count({
      where: {
        userId: id,
        readAt: null
      }
    }),
    prisma.auditLog.count({
      where: {
        actorId: id
      }
    })
  ]);

  return {
    userId: id,
    assets: {
      owned: ownedAssets
    },
    auctions: {
      bidsSubmitted: submittedBids,
      ordersAsBuyer: auctionOrdersAsBuyer,
      ordersAsVendor: auctionOrdersAsVendor
    },
    rentals: {
      ordersAsBuyer: rentalOrdersAsBuyer,
      ordersAsVendor: rentalOrdersAsVendor
    },
    serviceRequests: {
      created: serviceRequests
    },
    wallet: {
      payments,
      transactions: walletTransactions
    },
    verification: {
      requests: verificationRequests
    },
    notifications: {
      unread: unreadNotifications
    },
    audit: {
      actions: auditLogs
    }
  };
}

async function listAuditLogs(id, query) {
  await assertUserExists(id);

  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = buildUserAuditLogFilters(id, query);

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

module.exports = {
  getActivitySummary,
  getById,
  getMe,
  list,
  listAuditLogs,
  updateMe,
  updateRoles,
  updateStatus
};
