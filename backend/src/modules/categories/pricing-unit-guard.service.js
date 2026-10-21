const HttpError = require('../../utils/http-error');

async function updateCategoryWithPricingGuard(tx, id, data, include) {
  await tx.$queryRaw`SELECT "id" FROM "categories" WHERE "id" = CAST(${id} AS uuid) FOR UPDATE`;
  const current = await tx.category.findUnique({ where: { id } });
  if (!current) throw new HttpError(404, 'Category not found');
  if (data.durationUnit !== current.durationUnit && (await tx.asset.count({ where: { categoryId: id } }))) {
    throw new HttpError(
      409,
      'Satuan tarif kategori sudah digunakan listing. Buat kategori baru agar tarif dan histori tidak berubah.'
    );
  }
  return tx.category.update({ where: { id }, data, include });
}

async function assertListingCategoryPricing(tx, asset, nextCategoryId) {
  await tx.$queryRaw`SELECT "id" FROM "assets" WHERE "id" = CAST(${asset.id} AS uuid) FOR UPDATE`;
  const current = await tx.asset.findUnique({ where: { id: asset.id } });
  if (!current) throw new HttpError(404, 'Asset not found');
  const ids = [...new Set([current.categoryId, nextCategoryId].filter(Boolean))].sort();
  for (const id of ids)
    await tx.$queryRaw`SELECT "id" FROM "categories" WHERE "id" = CAST(${id} AS uuid) FOR SHARE`;
  const categories = await tx.category.findMany({ where: { id: { in: ids } } });
  const before = categories.find((item) => item.id === current.categoryId);
  const after = categories.find((item) => item.id === nextCategoryId);
  if (!after || after.status !== 'ACTIVE') throw new HttpError(409, 'Kategori tujuan tidak lagi aktif.');
  if (
    before?.durationUnit !== after.durationUnit &&
    (current.metadata?.rentalPricing?.unitPriceAmount != null ||
      (await tx.assetAvailability.count({ where: { assetId: asset.id } })))
  )
    throw new HttpError(
      409,
      'Listing sudah memiliki tarif atau jadwal dengan satuan berbeda. Buat listing baru untuk kategori ini.'
    );
}

module.exports = { assertListingCategoryPricing, updateCategoryWithPricingGuard };
