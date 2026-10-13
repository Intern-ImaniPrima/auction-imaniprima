const env = require('../config/env');

function validateStorageRedirect(value, config = env) {
  const url = new URL(value);
  const endpoint = config.s3PublicEndpoint || config.s3Endpoint;
  const origins = endpoint
    ? [new URL(endpoint).origin]
    : [
        `https://${config.s3Bucket}.s3.${config.s3Region}.amazonaws.com`,
        `https://s3.${config.s3Region}.amazonaws.com`,
        ...(config.s3Region === 'us-east-1'
          ? [`https://${config.s3Bucket}.s3.amazonaws.com`, 'https://s3.amazonaws.com']
          : [])
      ];
  const localHttp = config.nodeEnv !== 'production' || config.deploymentProfile === 'local-uat';
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.hash ||
    !origins.includes(url.origin) ||
    (url.protocol !== 'https:' && !(localHttp && loopback && url.protocol === 'http:'))
  ) {
    throw new TypeError('Storage redirect destination is not allowed');
  }
  return url.href;
}

module.exports = { validateStorageRedirect };
