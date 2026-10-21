const prisma = require('../../config/prisma');
const ROLES = require('../../constants/roles');
const HttpError = require('../../utils/http-error');
const { rethrowCapacityError } = require('../../utils/rental-quantity');
const { isRetryableTransactionError } = require('../../utils/transaction-lock');
const audit = require('../audit-logs/audit-log.service');
const { createSchema, updateSchema } = require('./inventory-pool.validation');

const include = {
  listings: {
    select: { id: true, name: true, status: true, totalQuantity: true },
    orderBy: { id: 'asc' },
    take: 100
  },
  _count: { select: { listings: true } }
};
function serialize(pool) {
  const { _count, ...data } = pool;
  return {
    ...data,
    listingCount: _count.listings,
    listingsTruncated: _count.listings > data.listings.length
  };
}
const isAdmin = (auth) => auth.roles.includes(ROLES.ADMIN);
function assertAccess(auth, ownerId) {
  if (!isAdmin(auth) && !(auth.roles.includes(ROLES.VENDOR) && auth.userId === ownerId)) {
    throw new HttpError(403, 'Sumber stok hanya dapat diakses Seller pemilik atau Admin.');
  }
}
function rethrow(error) {
  if (error.code === 'P2002')
    throw new HttpError(
      409,
      'Referensi fisik sudah terdaftar. Gunakan sumber stok yang sama, bukan membuat duplikat.'
    );
  if (isRetryableTransactionError(error))
    throw new HttpError(409, 'Stok sedang diproses. Coba kembali tanpa mengubah rincian permintaan.');
  return rethrowCapacityError(error);
}
async function getById(id, auth, client = prisma) {
  const pool = await client.inventoryPool.findUnique({ where: { id }, include });
  if (!pool) throw new HttpError(404, 'Sumber stok tidak ditemukan.');
  assertAccess(auth, pool.ownerId);
  return serialize(pool);
}
async function list(auth, query = {}) {
  const ownerId = isAdmin(auth) ? query.ownerId : auth.userId;
  if (!isAdmin(auth)) assertAccess(auth, query.ownerId || auth.userId);
  const where = ownerId ? { ownerId } : {};
  const page = query.page || 1;
  const limit = query.limit || 20;
  const [total, items] = await prisma.$transaction([
    prisma.inventoryPool.count({ where }),
    prisma.inventoryPool.findMany({
      where,
      include,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit
    })
  ]);
  return { items: items.map(serialize), meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}
async function create(auth, input) {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, 'Rincian sumber stok tidak valid.');
  const payload = parsed.data;
  const ownerId = payload.ownerId || (!isAdmin(auth) ? auth.userId : null);
  if (!ownerId) throw new HttpError(400, 'Admin harus memilih Seller pemilik sumber stok.');
  assertAccess(auth, ownerId);
  try {
    return await prisma.$transaction(async (tx) => {
      const owner = await tx.user.findFirst({
        where: { id: ownerId, status: 'ACTIVE', roles: { some: { role: { name: ROLES.VENDOR } } } }
      });
      if (!owner) throw new HttpError(409, 'Pemilik sumber stok harus merupakan Seller aktif.');
      const pool = await tx.inventoryPool.create({ data: { ...payload, ownerId }, include });
      await audit.create(
        {
          actorId: auth.userId,
          actorRole: isAdmin(auth) ? ROLES.ADMIN : ROLES.VENDOR,
          action: 'INVENTORY_POOL_CREATED',
          entityType: 'InventoryPool',
          entityId: pool.id,
          metadata: { ownerId, totalQuantity: pool.totalQuantity }
        },
        tx
      );
      return serialize(pool);
    });
  } catch (error) {
    return rethrow(error);
  }
}
async function link(id, auth, assetId) {
  try {
    return await prisma.$transaction(async (tx) => {
      await getById(id, auth, tx);
      const initial = await tx.asset.findUnique({ where: { id: assetId } });
      if (!initial) throw new HttpError(404, 'Listing tidak ditemukan.');
      assertAccess(auth, initial.ownerId);
      await tx.$queryRaw`SELECT id FROM assets WHERE id = CAST(${assetId} AS uuid) FOR UPDATE NOWAIT`;
      await tx.$queryRaw`SELECT id FROM inventory_pools WHERE id = CAST(${id} AS uuid) FOR UPDATE NOWAIT`;
      const pool = await getById(id, auth, tx);
      const asset = await tx.asset.findUniqueOrThrow({ where: { id: assetId } });
      if (asset.ownerId !== pool.ownerId)
        throw new HttpError(409, 'Listing dan sumber stok harus dimiliki Seller yang sama.');
      if (asset.inventoryPoolId === id) return pool;
      if (asset.inventoryPoolId)
        throw new HttpError(409, 'Listing sudah terhubung ke sumber stok lain dan tidak dapat dipindahkan.');
      if (asset.totalQuantity !== pool.totalQuantity)
        throw new HttpError(409, 'Jumlah stok listing harus sama dengan sumber stok bersama.');
      if (asset.status === 'ARCHIVED') throw new HttpError(409, 'Listing arsip tidak dapat dihubungkan.');
      await tx.asset.update({ where: { id: assetId }, data: { inventoryPoolId: id } });
      await audit.create(
        {
          actorId: auth.userId,
          actorRole: isAdmin(auth) ? ROLES.ADMIN : ROLES.VENDOR,
          action: 'INVENTORY_POOL_LINKED',
          entityType: 'InventoryPool',
          entityId: id,
          metadata: { assetId }
        },
        tx
      );
      return getById(id, auth, tx);
    });
  } catch (error) {
    return rethrow(error);
  }
}
async function update(id, auth, input) {
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, 'Perubahan sumber stok tidak valid.');
  try {
    return await prisma.$transaction(async (tx) => {
      await getById(id, auth, tx);
      // NOWAIT avoids a cycle with bookings which already lock their listing before the pool.
      await tx.$queryRaw`SELECT id FROM assets WHERE inventory_pool_id = CAST(${id} AS uuid) ORDER BY id FOR UPDATE NOWAIT`;
      await tx.$queryRaw`SELECT id FROM inventory_pools WHERE id = CAST(${id} AS uuid) FOR UPDATE NOWAIT`;
      await tx.$queryRaw`SELECT id FROM assets WHERE inventory_pool_id = CAST(${id} AS uuid) ORDER BY id FOR UPDATE NOWAIT`;
      await getById(id, auth, tx);
      const pool = await tx.inventoryPool.update({ where: { id }, data: parsed.data, include });
      await audit.create(
        {
          actorId: auth.userId,
          actorRole: isAdmin(auth) ? ROLES.ADMIN : ROLES.VENDOR,
          action: 'INVENTORY_POOL_UPDATED',
          entityType: 'InventoryPool',
          entityId: id,
          metadata: { totalQuantity: pool.totalQuantity, name: pool.name }
        },
        tx
      );
      return serialize(pool);
    });
  } catch (error) {
    return rethrow(error);
  }
}

module.exports = { list, getById, create, link, update };
