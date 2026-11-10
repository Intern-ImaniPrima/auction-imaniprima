const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');
const {
  loadProxyConfiguration,
} = require('../node_modules/@angular/build/src/utils/load-proxy-config');

const root = path.resolve(__dirname, '..');
const workspace = JSON.parse(fs.readFileSync(path.join(root, 'angular.json'), 'utf8'));

function apiBaseUrl(file) {
  const source = ts.createSourceFile(
    file,
    fs.readFileSync(path.join(root, file), 'utf8'),
    ts.ScriptTarget.Latest,
  );
  let value;
  function visit(node) {
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText(source) === 'apiBaseUrl' &&
      ts.isStringLiteral(node.initializer)
    ) {
      value = node.initializer.text;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.equal(typeof value, 'string');
  return value;
}

test('development sessions use a relative API behind the Angular proxy', async () => {
  assert.equal(apiBaseUrl('src/environments/environment.ts'), '/api/v1');
  const serve = workspace.projects.frontend.architect.serve;
  assert.equal(serve.defaultConfiguration, 'development');
  assert.equal(serve.configurations.development.proxyConfig, 'proxy.conf.json');
  const proxy = await loadProxyConfiguration(root, serve.configurations.development.proxyConfig);
  for (const requestPath of [
    '/api/v1/auth/login',
    '/api/v1/auth/session',
    '/socket.io/?EIO=4',
    '/uploads/listings/photo.webp',
  ]) {
    const entries = Object.entries(proxy).filter(([pattern]) =>
      new RegExp(pattern).test(requestPath),
    );
    assert.equal(entries.length, 1, requestPath);
    const [, options] = entries[0];
    assert.equal(options.target, 'http://127.0.0.1:3000');
    assert.equal(options.changeOrigin, false);
    assert.notEqual(options.secure, false);
    assert.notEqual(options.rewriteWsOrigin, true);
    if (requestPath.startsWith('/socket.io/')) assert.equal(options.ws, true);
  }
});

test('development proxy cannot capture unrelated pages or private upload namespaces', async () => {
  const proxy = await loadProxyConfiguration(root, 'proxy.conf.json');
  for (const requestPath of [
    '/auth',
    '/rentals',
    '/api-other/auth',
    '/socket.io-other',
    '/uploads/verifications/file.pdf',
    '/uploads/fulfillment-evidence/file.pdf',
  ]) {
    assert.equal(
      Object.keys(proxy).some((pattern) => new RegExp(pattern).test(requestPath)),
      false,
      requestPath,
    );
  }
});

test('production reverse-proxy and isolated E2E configuration remain separate', () => {
  assert.equal(apiBaseUrl('src/environments/environment.production.ts'), '/api/v1');
  assert.equal(apiBaseUrl('src/environments/environment.e2e.ts'), 'http://localhost:3200/api/v1');
  const serve = workspace.projects.frontend.architect.serve.configurations;
  assert.equal(serve.production.proxyConfig, undefined);
  assert.equal(serve.e2e.proxyConfig, undefined);
});

test('production loads styles without inline event handlers blocked by script CSP', () => {
  const optimization =
    workspace.projects.frontend.architect.build.configurations.production.optimization;
  assert.equal(optimization.styles.inlineCritical, false);
  assert.equal(optimization.styles.minify, true);
  assert.equal(optimization.scripts, true);
});
