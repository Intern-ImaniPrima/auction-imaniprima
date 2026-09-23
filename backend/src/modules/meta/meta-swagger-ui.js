const swaggerUi = require('swagger-ui-express');

const { buildOpenApiDocument } = require('../../contracts/openapi');
const { API_PREFIX } = require('../../contracts/route-mounts.constants');

const swaggerDocument = buildOpenApiDocument();
const swaggerUiOptions = {
  customSiteTitle: 'Imani Prima Marketplace API',
  customRobots: 'noindex, nofollow',
  swaggerOptions: {
    displayRequestDuration: true,
    docExpansion: 'none',
    filter: true,
    persistAuthorization: false
  }
};
const swaggerUiBasePath = `${API_PREFIX}/meta/docs/`;
const swaggerUiHtml = swaggerUi
  .generateHTML(swaggerDocument, swaggerUiOptions)
  .replace('<head>', `<head>\n  <base href="${swaggerUiBasePath}">`);

function setSwaggerUiHeaders(req, res, next) {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'self'; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; img-src 'self' data:; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'"
  );
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  return next();
}

function getSwaggerUiHtml() {
  return swaggerUiHtml;
}

module.exports = {
  getSwaggerUiHtml,
  setSwaggerUiHeaders,
  swaggerUiAssets: swaggerUi.serveFiles(swaggerDocument, swaggerUiOptions)
};
