const objectStorage = require('../utils/storage/object-storage');

function createListingMediaDelivery({ storage = objectStorage } = {}) {
  return async function listingMediaDelivery(req, res, next) {
    try {
      const requestedKey = req.params[0];
      const storageUrl = storage.toStorageUrl(`listings/${requestedKey}`);
      const download = await storage.createDownload(storageUrl, {
        disposition: 'inline'
      });

      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

      if (download.mode === 'redirect') {
        res.setHeader('Cache-Control', 'no-store');
        return res.redirect(307, download.signedUrl);
      }

      if (download.mode !== 'local' || !download.absolutePath) {
        throw new TypeError('Listing media download descriptor is invalid');
      }

      res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      return res.sendFile(download.absolutePath, (error) => {
        if (error) next(error);
      });
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = {
  createListingMediaDelivery,
  listingMediaDelivery: createListingMediaDelivery()
};
