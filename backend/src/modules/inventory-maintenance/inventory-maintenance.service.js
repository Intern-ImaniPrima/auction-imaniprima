const prisma = require('../../config/prisma');
const HttpError = require('../../utils/http-error');
const { quantityOf, rethrowCapacityError } = require('../../utils/rental-quantity');
const audit = require('../audit-logs/audit-log.service');

function assertAccess(auth, asset) {
  if (!asset) throw new HttpError(404, 'Listing tidak ditemukan.');
  if (!auth.roles.includes('ADMIN') && !(auth.roles.includes('VENDOR') && asset.ownerId === auth.userId)) {
    throw new HttpError(403, 'Hanya pemilik Seller atau Admin yang dapat mengatur maintenance.');
  }
}

async function managedAsset(client, id, auth, lock = false) {
  if (lock) await client.$queryRaw`SELECT id FROM assets WHERE id = CAST(${id} AS uuid) FOR UPDATE`;
  const asset = await client.asset.findUnique({ where: { id } });
  assertAccess(auth, asset);
  return asset;
}

async function list(assetId, auth, query = {}) {
  await managedAsset(prisma, assetId, auth);
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = { assetId, ...(query.status ? { status: query.status } : {}) };
  const [total, items] = await prisma.$transaction([
    prisma.inventoryMaintenance.count({ where }),
    prisma.inventoryMaintenance.findMany({
      where,
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit
    })
  ]);
  return { items, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

async function create(assetId, auth, payload) {
  try {
    return await prisma.$transaction(async (tx) => {
      const asset = await managedAsset(tx, assetId, auth, true);
      const existing = await tx.inventoryMaintenance.findUnique({
        where: { assetId_clientRequestId: { assetId, clientRequestId: payload.clientRequestId } }
      });
      if (existing) {
        if (
          +existing.startAt !== +payload.startAt ||
          +existing.endAt !== +payload.endAt ||
          existing.quantity !== payload.quantity ||
          existing.reason !== payload.reason
        ) {
          throw new HttpError(409, 'Referensi maintenance sudah dipakai untuk rincian berbeda.');
        }
        return existing;
      }
      if (asset.status === 'ARCHIVED')
        throw new HttpError(409, 'Listing arsip tidak dapat dijadwalkan maintenance.');
      if (
        !(payload.startAt instanceof Date) ||
        !(payload.endAt instanceof Date) ||
        !Number.isFinite(+payload.startAt) ||
        !Number.isFinite(+payload.endAt) ||
        payload.startAt <= new Date() ||
        payload.endAt <= payload.startAt
      ) {
        throw new HttpError(400, 'Maintenance harus mendatang dan waktu selesai harus setelah mulai.');
      }
      if (quantityOf(payload.quantity) > quantityOf(asset.totalQuantity)) {
        throw new HttpError(409, 'Jumlah maintenance melebihi stok listing.');
      }
      const record = await tx.inventoryMaintenance.create({
        data: { ...payload, assetId, createdById: auth.userId }
      });
      await audit.create(
        {
          actorId: auth.userId,
          actorRole: auth.roles.includes('ADMIN') ? 'ADMIN' : 'VENDOR',
          action: 'INVENTORY_MAINTENANCE_CREATED',
          entityType: 'InventoryMaintenance',
          entityId: record.id,
          metadata: {
            assetId,
            quantity: record.quantity,
            startAt: record.startAt.toISOString(),
            endAt: record.endAt.toISOString()
          }
        },
        tx
      );
      return record;
    });
  } catch (error) {
    return rethrowCapacityError(error);
  }
}

async function cancel(assetId, id, auth) {
  return prisma.$transaction(async (tx) => {
    await managedAsset(tx, assetId, auth, true);
    const existing = await tx.inventoryMaintenance.findFirst({ where: { id, assetId } });
    if (!existing) throw new HttpError(404, 'Maintenance tidak ditemukan pada listing ini.');
    if (existing.status === 'CANCELLED') return existing;
    const record = await tx.inventoryMaintenance.update({
      where: { id },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelledById: auth.userId
      }
    });
    await audit.create(
      {
        actorId: auth.userId,
        actorRole: auth.roles.includes('ADMIN') ? 'ADMIN' : 'VENDOR',
        action: 'INVENTORY_MAINTENANCE_CANCELLED',
        entityType: 'InventoryMaintenance',
        entityId: record.id,
        metadata: { assetId, quantity: record.quantity }
      },
      tx
    );
    return record;
  });
}

module.exports = { list, create, cancel };
