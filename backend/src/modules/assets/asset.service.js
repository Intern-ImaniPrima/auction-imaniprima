const prisma = require('../../config/prisma');
const { ASSET_STATUSES } = require('../../constants/assets');
const ROLES = require('../../constants/roles');
const HttpError = require('../../utils/http-error');
const { assetInclude, serializeAsset } = require('./asset.serializer');

function isAdmin(auth) {
  return auth.roles.includes(ROLES.ADMIN);
}

function assertVerifiedVendor(user) {
  if (!user.roles.includes(ROLES.VENDOR)) {
    throw new HttpError(403, 'Vendor role is required');
  }

  if (user.verificationStatus !== 'VERIFIED') {
    throw new HttpError(403, 'Vendor account must be verified before managing assets');
  }
}

function assertCanManageAsset(auth, asset) {
  if (isAdmin(auth) || asset.ownerId === auth.userId) {
    return;
  }

  throw new HttpError(403, 'Asset access is not allowed');
}

function buildAssetData(payload) {
  const data = {};

  if (payload.name !== undefined) data.name = payload.name;
  if (payload.description !== undefined) data.description = payload.description || null;
  if (payload.assetType !== undefined) data.assetType = payload.assetType;
  if (payload.status !== undefined) data.status = payload.status;
  if (payload.baseLocation !== undefined) data.baseLocation = payload.baseLocation;
  if (payload.serviceArea !== undefined) data.serviceArea = payload.serviceArea || null;
  if (payload.capacityValue !== undefined) data.capacityValue = payload.capacityValue;
  if (payload.capacityUnit !== undefined) data.capacityUnit = payload.capacityUnit || null;
  if (payload.metadata !== undefined) data.metadata = payload.metadata;

  return data;
}

async function create(auth, user, payload) {
  assertVerifiedVendor(user);

  const asset = await prisma.asset.create({
    data: {
      ownerId: auth.userId,
      ...buildAssetData(payload)
    },
    include: assetInclude
  });

  return serializeAsset(asset);
}

async function list(query, auth) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = {};

  if (query.assetType) {
    where.assetType = query.assetType;
  }

  if (isAdmin(auth)) {
    if (query.status) {
      where.status = query.status;
    }
  } else {
    where.status = ASSET_STATUSES.ACTIVE;
  }

  const [total, assets] = await prisma.$transaction([
    prisma.asset.count({
      where
    }),
    prisma.asset.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: assetInclude
    })
  ]);

  return {
    items: assets.map(serializeAsset),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function listMine(ownerId, query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = {
    ownerId
  };

  if (query.assetType) {
    where.assetType = query.assetType;
  }

  if (query.status) {
    where.status = query.status;
  }

  const [total, assets] = await prisma.$transaction([
    prisma.asset.count({
      where
    }),
    prisma.asset.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: assetInclude
    })
  ]);

  return {
    items: assets.map(serializeAsset),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function getById(id, auth) {
  const asset = await prisma.asset.findUnique({
    where: {
      id
    },
    include: assetInclude
  });

  if (!asset) {
    throw new HttpError(404, 'Asset not found');
  }

  const canViewPrivate = isAdmin(auth) || asset.ownerId === auth.userId;

  if (asset.status !== ASSET_STATUSES.ACTIVE && !canViewPrivate) {
    throw new HttpError(403, 'Asset access is not allowed');
  }

  return serializeAsset(asset);
}

async function update(id, auth, user, payload) {
  const existingAsset = await prisma.asset.findUnique({
    where: {
      id
    }
  });

  if (!existingAsset) {
    throw new HttpError(404, 'Asset not found');
  }

  assertCanManageAsset(auth, existingAsset);

  if (!isAdmin(auth)) {
    assertVerifiedVendor(user);
  }

  if (existingAsset.status === ASSET_STATUSES.ARCHIVED) {
    throw new HttpError(409, 'Archived asset cannot be updated');
  }

  const asset = await prisma.asset.update({
    where: {
      id
    },
    data: buildAssetData(payload),
    include: assetInclude
  });

  return serializeAsset(asset);
}

async function archive(id, auth) {
  const existingAsset = await prisma.asset.findUnique({
    where: {
      id
    }
  });

  if (!existingAsset) {
    throw new HttpError(404, 'Asset not found');
  }

  assertCanManageAsset(auth, existingAsset);

  const asset = await prisma.asset.update({
    where: {
      id
    },
    data: {
      status: ASSET_STATUSES.ARCHIVED
    },
    include: assetInclude
  });

  return serializeAsset(asset);
}

module.exports = {
  archive,
  assertCanManageAsset,
  assertVerifiedVendor,
  create,
  getById,
  isAdmin,
  list,
  listMine,
  update
};
