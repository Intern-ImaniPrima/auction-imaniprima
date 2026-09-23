function sendStorageDownload(res, download) {
  res.setHeader('Cache-Control', 'private, no-store');

  if (download.mode === 'redirect') {
    return res.redirect(302, download.signedUrl);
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
