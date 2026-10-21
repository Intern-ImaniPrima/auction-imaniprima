const HttpError = require('../../utils/http-error');

const REQUEST_CATEGORY_REQUIRED = 'Pilih kategori layanan sebelum membuka atau menerbitkan kebutuhan.';
const LEGACY_REQUEST_CATEGORY_REQUIRED =
  'Kebutuhan ini belum memiliki kategori. Minta Buyer memperbaiki kategori sebelum melanjutkan lelang.';

async function assertRequestCategory(client, categoryId, missingStatus = 400) {
  if (!categoryId) {
    throw new HttpError(
      missingStatus,
      missingStatus === 400 ? REQUEST_CATEGORY_REQUIRED : LEGACY_REQUEST_CATEGORY_REQUIRED
    );
  }

  // Keep archiving serialized with publication and resource commitment.
  const [category] = await client.$queryRaw`
    SELECT "id", "status" FROM "categories"
    WHERE "id" = CAST(${categoryId} AS uuid) FOR SHARE
  `;
  if (!category || category.status !== 'ACTIVE') {
    throw new HttpError(409, 'Kategori kebutuhan tidak aktif. Pilih kategori layanan yang aktif.');
  }
  return category;
}

module.exports = { assertRequestCategory, REQUEST_CATEGORY_REQUIRED };
