const env = require('../config/env');
const { validateStorageRedirect } = require('./storage-redirect');

function sendStorageDownload(res, download, config = env) {
  res.setHeader('Cache-Control', 'private, no-store');

  if (download.mode === 'redirect') {
    return res.redirect(302, validateStorageRedirect(download.signedUrl, config));
  }

  if (download.mode !== 'local' || !download.absolutePath) {
    throw new TypeError('Storage download descriptor is invalid');
  }

  if (download.mimeType) {
    res.type(download.mimeType);
  }

  return res.download(download.absolutePath, download.downloadName);
}

module.exports = {
  sendStorageDownload
};
