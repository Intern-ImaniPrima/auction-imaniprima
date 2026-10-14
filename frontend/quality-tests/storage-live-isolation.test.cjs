const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const filename = path.resolve(__dirname, '../e2e/support/storage-live-isolation.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const loaded = { exports: {} };
vm.runInNewContext(compiled, {
  module: loaded,
  exports: loaded.exports,
  require: createRequire(filename),
  __dirname: path.dirname(filename),
  URL,
});
const { assertStorageLiveDatabase, assertStorageLiveRoot, STORAGE_LIVE_PARENT } = loaded.exports;
const id = '0123456789abcdef0123456789abcdef';
const url = `postgresql://fixture:fixture@127.0.0.1:5435/auction_storage_e2e_${id}?schema=e2e_storage_live`;

test('accepts only the explicit disposable storage database target', () => {
  assert.equal(assertStorageLiveDatabase(url), url);
});

for (const [name, value] of [
  ['missing URL', undefined],
  ['malformed URL', 'confidential-invalid-value'],
  ['development database', url.replace(`auction_storage_e2e_${id}`, 'auction_imaniprima')],
  ['public schema', url.replace('schema=e2e_storage_live', 'schema=public')],
  ['duplicate schema', `${url}&schema=public`],
  ['remote host', url.replace('127.0.0.1', 'example.com')],
  ['development port', url.replace(':5435/', ':5432/')],
  ['connection override', `${url}&host=example.com`],
]) {
  test(`rejects ${name} without revealing the provided URL`, () => {
    assert.throws(
      () => assertStorageLiveDatabase(value),
      (error) => {
        assert.match(error.message, /Live storage tests require/);
        if (value) assert.ok(!error.message.includes(value));
        return true;
      },
    );
  });
}

for (const [name, symbolicLink, directory] of [
  ['symlink ancestor', true, true],
  ['non-directory ancestor', false, false],
]) {
  test(`rejects ${name} before storage can be accessed`, () => {
    const isolated = { exports: {} };
    vm.runInNewContext(compiled, {
      module: isolated,
      exports: isolated.exports,
      require: (name) =>
        name === 'node:fs'
          ? {
              lstatSync: () => ({
                isSymbolicLink: () => symbolicLink,
                isDirectory: () => directory,
              }),
            }
          : createRequire(filename)(name),
      __dirname: path.dirname(filename),
      URL,
    });
    assert.throws(
      () => isolated.exports.assertStorageLiveRoot(path.join(STORAGE_LIVE_PARENT, id)),
      /symlinks or non-directory ancestors/,
    );
  });
}

test('accepts a unique fixture directory within the dedicated parent', () => {
  const root = path.join(STORAGE_LIVE_PARENT, id);
  assert.equal(assertStorageLiveRoot(root), root);
});

for (const [name, value] of [
  ['missing root', undefined],
  ['parent itself', STORAGE_LIVE_PARENT],
  ['development uploads', path.resolve(STORAGE_LIVE_PARENT, '../../uploads')],
  ['nested run directory', path.join(STORAGE_LIVE_PARENT, id, id)],
  ['non-unique name', path.join(STORAGE_LIVE_PARENT, 'current')],
]) {
  test(`rejects ${name}`, () => {
    assert.throws(() => assertStorageLiveRoot(value), /Live storage/);
  });
}
