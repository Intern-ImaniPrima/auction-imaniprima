const { Prisma } = require('@prisma/client');
const HttpError = require('../../utils/http-error');
const configService = require('./marketplace-config.service');
const { assertBuyerEligible, assertSellerEligible } = require('./marketplace-policy.service');
const { isAdmin } = require('../../utils/authorization');
const { isMoney } = require('../../utils/money');

function publicListingWhere(config) {
  return {
    status: 'ACTIVE',
    category: { is: { status: 'ACTIVE' } },
    owner: {
      is: {
        status: 'ACTIVE',
        ...(config.sellerKybRequired ? { verificationStatus: 'VERIFIED' } : {})
      }
    }
  };
}

function listingReadWhere(auth, config) {
  if (isAdmin(auth)) return {};
  return { OR: [{ ownerId: auth.userId }, publicListingWhere(config)] };
}

async function assertListingCommitment(tx, assetId, allowInventory = false) {
  const [asset] = await tx.$queryRaw`
    SELECT "id", "owner_id" AS "ownerId", "category_id" AS "categoryId", "status"
    FROM "assets" WHERE "id" = CAST(${assetId} AS uuid) FOR UPDATE
  `;
  if (!asset || !(allowInventory ? ['ACTIVE', 'INVENTORY'] : ['ACTIVE']).includes(asset.status))
    throw new HttpError(409, 'Listing tidak lagi tersedia untuk pemesanan baru.');
  if (asset.categoryId) {
    const [category] = await tx.$queryRaw`
      SELECT "id", "status" FROM "categories"
      WHERE "id" = CAST(${asset.categoryId} AS uuid) FOR SHARE
    `;
    if (!category || category.status !== 'ACTIVE')
      throw new HttpError(409, 'Kategori listing tidak lagi aktif untuk pemesanan baru.');
  }
  return asset;
}

async function assertGroupBookingActors(tx, buyerId, sellerIds, amount, currency, config = null) {
  if (!isMoney(amount)) {
    throw new HttpError(
      409,
      'Total sewa dan deposit melebihi batas nominal transaksi. Kurangi jumlah atau durasi.'
    );
  }
  const uniqueSellerIds = [...new Set((sellerIds || []).filter(Boolean))];
  const ids = [...new Set([buyerId, ...uniqueSellerIds])].sort();
  await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" IN (${Prisma.join(ids.map((id) => Prisma.sql`CAST(${id} AS uuid)`))}) ORDER BY "id" FOR SHARE`;
  const users = await tx.user.findMany({
    where: { id: { in: ids } },
    include: { roles: { include: { role: true } } }
  });
  const asActor = (id) => {
    const user = users.find((item) => item.id === id);
    if (!user || user.status !== 'ACTIVE')
      throw new HttpError(409, 'Akun pihak transaksi tidak lagi aktif. Muat ulang sebelum melanjutkan.');
    return { ...user, roles: user.roles.map((entry) => entry.role.name) };
  };
  const resolved = config || (await configService.ensureConfig(tx));
  const buyer = asActor(buyerId);
  await assertBuyerEligible(buyer, amount, currency, resolved);
  const sellersById = new Map();
  for (const sellerId of uniqueSellerIds) {
    const seller = asActor(sellerId);
    await assertSellerEligible(seller, resolved);
    sellersById.set(sellerId, seller);
  }
  return { config: resolved, buyer, sellersById };
}

async function assertBookingActors(tx, buyerId, sellerId, amount, currency, config = null) {
  const { config: resolved } = await assertGroupBookingActors(
    tx,
    buyerId,
    [sellerId],
    amount,
    currency,
    config
  );
  return resolved;
}

module.exports = {
  assertBookingActors,
  assertGroupBookingActors,
  assertListingCommitment,
  publicListingWhere,
  listingReadWhere
};
