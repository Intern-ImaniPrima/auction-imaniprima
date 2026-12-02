const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

describe('Security overrides preserve configuration loading', () => {
  let directory;
  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'auction-toolchain-'));
  });
  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });
  it('lint excludes generated QA artifacts without excluding application or test source', () => {
    const child = spawnSync(
      process.execPath,
      [
        '-e',
        "const { ESLint } = require('eslint'); const lint = new ESLint(); Promise.all(process.argv.slice(1).map(file => lint.isPathIgnored(file))).then(flags => console.log(JSON.stringify(flags)));",
        'test-results/mentor/dist/bundle.js',
        'src/app.js',
        'scripts/configure-transport-categories.js',
        'integration-tests/transport-tracking.test.js'
      ],
      { cwd: path.resolve(__dirname, '../..'), encoding: 'utf8', timeout: 10000 }
    );
    expect(child.error).toBeUndefined();
    expect(child.status).toBe(0);
    expect(JSON.parse(child.stdout)).toEqual([true, false, false, false]);
  });
  it('Prisma can load a real JS configuration with the patched deepmerge module', async () => {
    await fs.writeFile(
      path.join(directory, 'prisma.config.js'),
      "const { defineConfig } = require('@prisma/config'); module.exports = defineConfig({ schema: 'schema.prisma' });"
    );
    // The temporary config must resolve the project's installed dependencies.
    await fs.symlink(
      path.resolve(__dirname, '../../node_modules'),
      path.join(directory, 'node_modules'),
      'junction'
    );
    // Prisma's ESM configuration loader must run in Node, not Jest's VM sandbox.
    const child = spawnSync(
      process.execPath,
      [
        '-e',
        "require('@prisma/config').loadConfigFromFile({ configRoot: process.argv[1] }).then(result => { if (result.error) process.exitCode = 1; else console.log(JSON.stringify({ schema: result.config.schema })); });",
        directory
      ],
      { cwd: path.resolve(__dirname, '../..'), encoding: 'utf8', timeout: 10000 }
    );
    expect(child.error).toBeUndefined();
    expect(child.status).toBe(0);
    expect(JSON.parse(child.stdout).schema).toBe(path.join(directory, 'schema.prisma'));
  });
  it('coverage tooling can load YAML without vulnerable argparse/sprintf-js dependencies', async () => {
    await fs.writeFile(
      path.join(directory, '.nycrc.yaml'),
      'all: true\ninclude:\n  - src/**/*.js\nexclude:\n  - src/**/__tests__/**\n'
    );
    const { loadNycConfig } = require('@istanbuljs/load-nyc-config');
    const config = await loadNycConfig({ cwd: directory });
    expect(config.all).toBe(true);
    expect(config.include).toEqual(['src/**/*.js']);
    expect(config.exclude).toEqual(['src/**/__tests__/**']);
  });
  it('coverage discovery preserves exclusions with patched glob and minimatch APIs', async () => {
    await fs.mkdir(path.join(directory, 'src/__tests__'), { recursive: true });
    await fs.writeFile(path.join(directory, 'src/service.js'), 'module.exports = 1;');
    await fs.writeFile(path.join(directory, 'src/__tests__/service.test.js'), 'test("fixture", () => {});');
    const TestExclude = require('test-exclude');
    const exclude = new TestExclude({
      cwd: directory,
      include: ['src/**/*.js'],
      exclude: ['**/__tests__/**']
    });
    expect(exclude.globSync()).toEqual(['src/service.js']);
    expect(await exclude.glob()).toEqual(['src/service.js']);
  });
  it.each(['backend', 'frontend'])('%s CI audits both runtime and the full toolchain', async (project) => {
    const root = path.resolve(__dirname, '../../..');
    const manifest = JSON.parse(await fs.readFile(path.join(root, project, 'package.json'), 'utf8'));
    expect(manifest.overrides['glob@>=9 <14.0.7']).toBe('14.0.7');
    expect(manifest.overrides['minimatch@>=7 <11.0.10']).toBe('11.0.10');
    const workflow = await fs.readFile(path.join(root, '.github/workflows', `${project}-ci.yml`), 'utf8');
    expect(workflow).toContain('npm audit --omit=dev --audit-level=low');
    expect(workflow).toMatch(/run: npm audit --audit-level=moderate/);
  });
});
