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
});
