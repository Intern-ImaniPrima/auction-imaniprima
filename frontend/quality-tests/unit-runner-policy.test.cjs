const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { test } = require('node:test');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const workspace = JSON.parse(fs.readFileSync(path.join(root, 'angular.json'), 'utf8'));
const jestConfig = require('../jest.config.cjs');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const allSpecs = ts.sys.readDirectory(path.join(root, 'src'), ['.ts'], [], ['**/*.spec.ts']);
const exclusions = ['node_modules/**', 'dist/**', 'test-results/**'];
const jestFiles = new Set(
  ts.sys.readDirectory(
    root,
    ['.ts'],
    exclusions,
    jestConfig.testMatch.map((pattern) => pattern.replace('<rootDir>/', '')),
  ),
);

function compiled(configPath) {
  const read = ts.readConfigFile(path.join(root, configPath), ts.sys.readFile);
  assert.equal(read.error, undefined, 'TypeScript config must parse');
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, root);
  assert.deepEqual(parsed.errors, [], 'TypeScript config must resolve');
  return parsed;
}

test('Jest discovers every unit spec without filename-based migration exclusions', () => {
  assert.ok(allSpecs.length > 0);
  assert.equal(jestFiles.size, allSpecs.length);
  assert.deepEqual(jestConfig.roots, ['<rootDir>/src']);
  assert.deepEqual(jestConfig.testMatch, ['**/src/**/*.spec.ts']);
  assert.deepEqual(jestConfig.modulePathIgnorePatterns, [
    '<rootDir>/test-results/',
    '<rootDir>/dist/',
  ]);
  for (const file of allSpecs) {
    assert.ok(jestFiles.has(file), path.relative(root, file));
  }
});

test('compiler and runner discovery agree on ownership of each spec', () => {
  const compiledFiles = new Set(compiled('tsconfig.jest.json').fileNames);
  for (const file of allSpecs) {
    assert.equal(jestFiles.has(file), compiledFiles.has(file), path.relative(root, file));
  }
});

test('the compiler retains explicit Jest imports and no legacy Karma target', () => {
  assert.deepEqual(compiled('tsconfig.jest.json').options.types, []);
  assert.equal(workspace.projects.frontend.architect.test, undefined);
  assert.equal(fs.existsSync(path.join(root, 'tsconfig.spec.json')), false);
  assert.equal(jestConfig.restoreMocks, true);
  assert.equal(jestConfig.clearMocks, true);
});

test('migrated specs use explicit Jest imports and do not skip test cases', () => {
  for (const file of jestFiles) {
    const source = ts.createSourceFile(
      file,
      fs.readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    assert.ok(
      source.statements.some(
        (node) => ts.isImportDeclaration(node) && node.moduleSpecifier.text === '@jest/globals',
      ),
      path.relative(root, file),
    );
    function visit(node) {
      if (ts.isIdentifier(node)) {
        assert.ok(
          !['jasmine', 'vi', 'spyOnProperty', 'xit', 'xdescribe', 'fit', 'fdescribe'].includes(
            node.text,
          ),
          path.relative(root, file) + ': ' + node.text,
        );
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        assert.notEqual(
          node.expression.text,
          'spyOn',
          path.relative(root, file) + ': global spyOn',
        );
      }
      if (
        ts.isPropertyAccessExpression(node) &&
        ['skip', 'only', 'todo'].includes(node.name.text)
      ) {
        assert.ok(
          !['it', 'test', 'describe'].includes(node.expression.getText(source)),
          path.relative(root, file),
        );
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
});

test('the unit gate and CI require policy and strict typecheck before Jest', () => {
  assert.equal(pkg.scripts.test, 'npm run test:all');
  assert.equal(
    pkg.scripts['test:unit-policy'],
    'node --test quality-tests/unit-runner-policy.test.cjs quality-tests/development-proxy.test.cjs quality-tests/monetary-display.test.cjs quality-tests/shell-icons.test.cjs quality-tests/readability.test.cjs',
  );
  assert.equal(
    pkg.scripts['test:all'],
    'npm run test:unit-policy && npm run test:jest:typecheck && npm run test:jest:ci',
  );
  assert.equal(pkg.scripts['test:ci'], 'npm run test:all');
  assert.equal(pkg.scripts['test:karma'], undefined);
  assert.equal(pkg.scripts['test:jest:ci'], 'jest --config jest.config.cjs --runInBand');
  assert.equal(pkg.scripts['test:jest:typecheck'], 'tsc --project tsconfig.jest.json --noEmit');
  const ci = fs.readFileSync(
    path.join(root, '..', '.github', 'workflows', 'frontend-ci.yml'),
    'utf8',
  );
  assert.match(ci, /run: npm run test:all/);
});

test('Jest retains Zone testing and the production Angular runtime is unchanged', () => {
  assert.equal(compiled('tsconfig.jest.json').options.target, ts.ScriptTarget.ES2016);
  assert.deepEqual(jestConfig.setupFilesAfterEnv, ['<rootDir>/quality-tests/jest-setup.ts']);
  const source = ts.createSourceFile(
    'jest-setup.ts',
    fs.readFileSync(path.join(root, 'quality-tests/jest-setup.ts'), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  assert.ok(
    source.statements.some(
      (node) =>
        ts.isExpressionStatement(node) &&
        ts.isCallExpression(node.expression) &&
        node.expression.expression.getText(source) === 'setupZoneTestEnv',
    ),
  );
  assert.deepEqual(workspace.projects.frontend.architect.build.options.polyfills, ['zone.js']);
});

test('retired Karma and Jasmine dependencies are absent from the manifest and lockfile', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const retired = [
    'karma',
    'karma-chrome-launcher',
    'karma-coverage',
    'karma-jasmine',
    'karma-jasmine-html-reporter',
    'jasmine-core',
    '@types/jasmine',
  ];
  for (const name of retired) {
    assert.equal(pkg.dependencies?.[name], undefined, name);
    assert.equal(pkg.devDependencies?.[name], undefined, name);
    assert.ok(
      !Object.keys(lock.packages).some(
        (key) => key.endsWith('/node_modules/' + name) || key === 'node_modules/' + name,
      ),
      name,
    );
  }
});

test('the CSS assertion moved from JSDOM is required by the browser gate and CI', () => {
  assert.equal(
    pkg.scripts['test:browser'],
    'playwright test --config=playwright.unit-browser.config.ts',
  );
  const ci = fs.readFileSync(
    path.join(root, '..', '.github', 'workflows', 'frontend-ci.yml'),
    'utf8',
  );
  assert.match(ci, /run: npm run test:browser/);
  const source = fs.readFileSync(path.join(root, 'e2e', 'unit-browser-boundaries.spec.ts'), 'utf8');
  assert.match(source, /getComputedStyle\(element\)\.display/);
  assert.match(source, /\.toBe\('none'\)/);
  const config = fs.readFileSync(path.join(root, 'playwright.unit-browser.config.ts'), 'utf8');
  assert.match(config, /unit-browser-boundaries\.spec\.ts/);
  assert.match(config, /desktop-chrome/);
  assert.match(config, /mobile-chrome/);
});

test('the patched coverage dependency loads a real YAML configuration', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'auction-frontend-coverage-'));
  try {
    fs.writeFileSync(
      path.join(directory, '.nycrc.yaml'),
      'all: true\ninclude:\n  - src/**/*.ts\nexclude:\n  - src/**/*.spec.ts\n',
    );
    const { loadNycConfig } = require('@istanbuljs/load-nyc-config');
    const config = await loadNycConfig({ cwd: directory });
    assert.equal(config.all, true);
    assert.deepEqual(config.include, ['src/**/*.ts']);
    assert.deepEqual(config.exclude, ['src/**/*.spec.ts']);
  } finally {
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
