const env = require('../config/env');
const prisma = require('../config/prisma');
const { ASSET_STATUSES } = require('../constants/assets');
const { isAdmin } = require('../utils/authorization');
const HttpError = require('../utils/http-error');
const { verifyListingMediaPreviewToken } = require('../utils/listing-media-preview-token');
const objectStorage = require('../utils/storage/object-storage');
const { validateStorageRedirect } = require('../utils/storage-redirect');
const authSessionService = require('../modules/auth/auth-session.service');
const { readBrowserRefreshToken } = require('../modules/auth/browser-session');
const marketplaceConfigService = require('../modules/marketplace-config/marketplace-config.service');

function isAssetPubliclyVisible(asset, marketplaceConfig) {
  if (!asset || asset.status !== ASSET_STATUSES.ACTIVE) {
    return false;
  }
  if (asset.category && asset.category.status !== 'ACTIVE') {
    return false;
  }
  if (asset.owner && asset.owner.status !== 'ACTIVE') {
    return false;
  }
  if (marketplaceConfig?.sellerKybRequired && asset.owner?.verificationStatus !== 'VERIFIED') {
    return false;
  }
  return true;
}

async function resolvePrivateMediaActor(req, { config, authSession }) {
  const authorization = req.headers?.authorization;
  if (typeof authorization === 'string' && authorization.startsWith('Bearer ')) {
    const accessToken = authorization.slice(7).trim();
    if (accessToken) {
      try {
        const authenticated = await authSession.authenticateAccessToken(accessToken);
        return {
          userId: authenticated.user.id,
          roles: authenticated.user.roles || []
        };
      } catch {
        // Fall through to cookie check.
      }
    }
  }

  try {
    const rawRefresh = readBrowserRefreshToken(req, config);
    if (!rawRefresh) return null;
    const { user } = await authSession.authenticateRefreshToken(rawRefresh);
    return { userId: user.id, roles: user.roles || [] };
  } catch {
    return null;
  }
}

function createListingMediaDelivery({
  storage = objectStorage,
  config = env,
  db = prisma,
  marketplaceConfig = marketplaceConfigService,
  authSession = authSessionService
} = {}) {
  return async function listingMediaDelivery(req, res, next) {
    try {
      const requestedKey = req.params[0];
      const storageUrl = storage.toStorageUrl(`listings/${requestedKey}`);

      const media =
        typeof db?.assetMedia?.findFirst === 'function'
          ? await db.assetMedia.findFirst({
              where: {
                OR: [{ storageUrl }, { thumbnailStorageUrl: storageUrl }]
              },
              include: {
                asset: {
                  select: {
                    id: true,
                    ownerId: true,
                    status: true,
                    category: { select: { status: true } },
                    owner: { select: { status: true, verificationStatus: true } }
                  }
                }
              }
            })
          : null;

      if (!media || !media.asset) {
        return next(new HttpError(404, 'Listing media not found'));
      }

      const activeConfig =
        typeof marketplaceConfig?.ensureConfig === 'function'
          ? await marketplaceConfig.ensureConfig()
          : { sellerKybRequired: false };
      const publicMedia = isAssetPubliclyVisible(media.asset, activeConfig);

      if (!publicMedia) {
        const previewToken = typeof req.query?.preview === 'string' ? req.query.preview : null;
        let authorized =
          Boolean(previewToken) &&
          verifyListingMediaPreviewToken(previewToken, {
            assetId: media.asset.id,
            storageUrl,
            secret: config.jwtAccessSecret
          });

        if (!authorized) {
          const actor = await resolvePrivateMediaActor(req, { config, authSession });
          authorized = Boolean(actor && (isAdmin(actor) || actor.userId === media.asset.ownerId));
        }

        if (!authorized) {
          return next(new HttpError(404, 'Listing media not found'));
        }
      }

      const download = await storage.createDownload(storageUrl, {
        disposition: 'inline'
      });

      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

      if (download.mode === 'redirect') {
        res.setHeader('Cache-Control', publicMedia ? 'no-store' : 'private, no-store');
        return res.redirect(307, validateStorageRedirect(download.signedUrl, config));
      }

      if (download.mode !== 'local' || !download.absolutePath) {
        throw new TypeError('Listing media download descriptor is invalid');
      }

      res.setHeader('Cache-Control', publicMedia ? 'public, max-age=86400, immutable' : 'private, no-store');
      return res.sendFile(download.absolutePath, (error) => {
        if (!error) return;
        if (error.code === 'ENOENT') {
          next(new HttpError(404, 'Listing media not found'));
          return;
        }
        next(error);
      });
    } catch (error) {
      if (error instanceof TypeError) {
        return next(new HttpError(400, 'Invalid listing media path'));
      }
      if (error?.code === 'ENOENT') {
        return next(new HttpError(404, 'Listing media not found'));
      }
      return next(error);
    }
  };
}

module.exports = {
  createListingMediaDelivery,
  isAssetPubliclyVisible,
  listingMediaDelivery: createListingMediaDelivery()
};
