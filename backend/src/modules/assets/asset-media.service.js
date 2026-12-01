const env = require('../../config/env');
const prisma = require('../../config/prisma');
const { ASSET_STATUSES } = require('../../constants/assets');
const HttpError = require('../../utils/http-error');
const { deleteStoredFile, saveListingImage } = require('../../utils/file-storage');
const logger = require('../../utils/logger');
const { assertSellerEligible } = require('../marketplace-config/marketplace-policy.service');
const { assetInclude, serializeAsset } = require('./asset.serializer');

function resolveMediaLimit() {
  if (
    !Number.isInteger(env.listingMediaMaxFiles) ||
    env.listingMediaMaxFiles < 1 ||
    env.listingMediaMaxFiles > 20
  ) {
    throw new TypeError('LISTING_MEDIA_MAX_FILES must be an integer between 1 and 20');
  }

  return env.listingMediaMaxFiles;
}

function assertCanManageMedia(asset, auth) {
  if (!asset) {
    throw new HttpError(404, 'Asset not found');
  }

  if (asset.ownerId !== auth.userId) {
    throw new HttpError(403, 'Only the listing owner can manage listing media');
  }

  if (asset.status === ASSET_STATUSES.INVENTORY) {
    throw new HttpError(409, 'Internal inventory does not support public listing photos');
  }

  if (asset.status === ASSET_STATUSES.ARCHIVED) {
    throw new HttpError(409, 'Archived listing media cannot be changed');
  }

  if (asset.status === ASSET_STATUSES.PENDING_APPROVAL) {
    throw new HttpError(409, 'Listing media cannot be changed while approval is pending');
  }
}

function approvalResetData(asset, marketplaceConfig) {
  if (asset.status !== ASSET_STATUSES.ACTIVE || !marketplaceConfig.listingApprovalRequired) {
    return null;
  }

  return {
    status: ASSET_STATUSES.DRAFT,
    submittedAt: null,
    reviewerId: null,
    reviewedAt: null,
    reviewNote: null
  };
}

async function findAssetForMedia(client, assetId) {
  return client.asset.findUnique({
    where: {
      id: assetId
    },
    include: {
      media: {
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }]
      }
    }
  });
}

async function cleanupStoredFiles(storageUrls, metadata) {
  for (const storageUrl of storageUrls.filter(Boolean)) {
    try {
      await deleteStoredFile(storageUrl);
    } catch (error) {
      logger.warn('listing_media_file_cleanup_failed', {
        ...metadata,
        storageUrl,
        error: logger.serializeError(error)
      });
    }
  }
}

async function preflightUpload(assetId, auth, user) {
  await assertSellerEligible(user);
  const mediaLimit = resolveMediaLimit();
  const initialAsset = await findAssetForMedia(prisma, assetId);

  assertCanManageMedia(initialAsset, auth);

  if (initialAsset.media.length >= mediaLimit) {
    throw new HttpError(409, `A listing can contain at most ${mediaLimit} images`);
  }
}

async function upload(assetId, auth, user, file) {
  const marketplaceConfig = await assertSellerEligible(user);
  const mediaLimit = resolveMediaLimit();
  const initialAsset = await findAssetForMedia(prisma, assetId);

  assertCanManageMedia(initialAsset, auth);

  if (initialAsset.media.length >= mediaLimit) {
    throw new HttpError(409, `A listing can contain at most ${mediaLimit} images`);
  }

  const storedImage = await saveListingImage(file);

  try {
    const asset = await prisma.$transaction(async (tx) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT "id" FROM "assets" WHERE "id" = CAST(${assetId} AS uuid) FOR UPDATE`;
      }
      const currentAsset = await findAssetForMedia(tx, assetId);
      assertCanManageMedia(currentAsset, auth);

      if (currentAsset.media.length >= mediaLimit) {
        throw new HttpError(409, `A listing can contain at most ${mediaLimit} images`);
      }

      const sortOrder =
        currentAsset.media.reduce((highest, media) => Math.max(highest, media.sortOrder), -1) + 1;

      await tx.assetMedia.create({
        data: {
          assetId,
          storageUrl: storedImage.storageUrl,
          thumbnailStorageUrl: storedImage.thumbnailStorageUrl,
          originalName: storedImage.originalName,
          sourceMimeType: storedImage.sourceMimetype,
          sourceSizeBytes: storedImage.sourceSize,
          mimeType: storedImage.mimetype,
          sizeBytes: storedImage.size,
          width: storedImage.width,
          height: storedImage.height,
          thumbnailSizeBytes: storedImage.thumbnailSize,
          sortOrder
        }
      });

      const resetData = approvalResetData(currentAsset, marketplaceConfig);

      if (resetData) {
        await tx.asset.update({
          where: {
            id: assetId
          },
          data: resetData
        });
      }

      return tx.asset.findUnique({
        where: {
          id: assetId
        },
        include: assetInclude
      });
    });

    return serializeAsset(asset, auth);
  } catch (error) {
    await cleanupStoredFiles([storedImage.storageUrl, storedImage.thumbnailStorageUrl], {
      assetId,
      operation: 'UPLOAD_ROLLBACK'
    });
    if (error?.code === 'P2002') {
      throw new HttpError(409, 'Media produk berubah bersamaan. Silakan unggah ulang.');
    }
    throw error;
  }
}

async function remove(assetId, mediaId, auth, user) {
  const marketplaceConfig = await assertSellerEligible(user);

  const result = await prisma.$transaction(async (tx) => {
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`SELECT "id" FROM "assets" WHERE "id" = CAST(${assetId} AS uuid) FOR UPDATE`;
    }
    const asset = await findAssetForMedia(tx, assetId);
    assertCanManageMedia(asset, auth);

    const media = asset.media.find((item) => item.id === mediaId);

    if (!media) {
      throw new HttpError(404, 'Listing media not found');
    }

    await tx.assetMedia.delete({
      where: {
        id: mediaId
      }
    });

    const resetData = approvalResetData(asset, marketplaceConfig);

    if (resetData) {
      await tx.asset.update({
        where: {
          id: assetId
        },
        data: resetData
      });
    }

    const updatedAsset = await tx.asset.findUnique({
      where: {
        id: assetId
      },
      include: assetInclude
    });

    return {
      asset: updatedAsset,
      storageUrls: [media.storageUrl, media.thumbnailStorageUrl]
    };
  });

  await cleanupStoredFiles(result.storageUrls, {
    assetId,
    mediaId,
    operation: 'DELETE'
  });

  return serializeAsset(result.asset, auth);
}

async function reorder(assetId, mediaIds, auth, user) {
  const marketplaceConfig = await assertSellerEligible(user);

  const asset = await prisma.$transaction(async (tx) => {
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`SELECT "id" FROM "assets" WHERE "id" = CAST(${assetId} AS uuid) FOR UPDATE`;
    }
    const currentAsset = await findAssetForMedia(tx, assetId);
    assertCanManageMedia(currentAsset, auth);

    const currentIds = currentAsset.media.map((media) => media.id);
    const submittedIds = new Set(mediaIds);
    const containsEveryMedia =
      mediaIds.length === currentIds.length &&
      submittedIds.size === mediaIds.length &&
      currentIds.every((id) => submittedIds.has(id));

    if (!containsEveryMedia) {
      throw new HttpError(400, 'Media order must include every listing image exactly once');
    }

    const orderChanged = currentIds.some((id, index) => mediaIds[index] !== id);

    if (orderChanged) {
      await tx.assetMedia.updateMany({
        where: {
          assetId
        },
        data: {
          sortOrder: {
            increment: 1000
          }
        }
      });

      for (const [sortOrder, id] of mediaIds.entries()) {
        await tx.assetMedia.update({
          where: {
            id
          },
          data: {
            sortOrder
          }
        });
      }

      const resetData = approvalResetData(currentAsset, marketplaceConfig);

      if (resetData) {
        await tx.asset.update({
          where: {
            id: assetId
          },
          data: resetData
        });
      }
    }

    return tx.asset.findUnique({
      where: {
        id: assetId
      },
      include: assetInclude
    });
  });

  return serializeAsset(asset, auth);
}

module.exports = {
  preflightUpload,
  remove,
  reorder,
  upload
};
