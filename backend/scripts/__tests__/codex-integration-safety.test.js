jest.mock('node:fs', () => ({
  readFileSync: jest.fn(),
  statSync: jest.fn(),
  mkdirSync: jest.fn()
}));
jest.mock('node:child_process', () => ({ spawnSync: jest.fn() }));
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn() }));

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { PrismaClient } = require('@prisma/client');
const { assertFixtureDatabase } = require('../../integration-tests/support/fixture-roles');
const { assertCodexDatabaseUrl, main } = require('../run-codex-integration');

const localCodex = 'postgresql://test:test@127.0.0.1:5434/auction_imaniprima_codex?schema=public';

describe('integration database safety', () => {
  it.each([
    localCodex,
    'postgresql://test:test@localhost:5434/auction_imaniprima_codex',
    'postgresql://test:test@127.0.0.1:5435/auction_imaniprima_integration'
  ])('allows an explicitly isolated local fixture target %s', (url) => {
    expect(() => assertFixtureDatabase({ NODE_ENV: 'test', DATABASE_URL: url })).not.toThrow();
  });

  it('allows the explicitly isolated CI target only in CI test mode', () => {
    const env = { NODE_ENV: 'test', DATABASE_URL: 'postgresql://test@127.0.0.1:5432/auction_ci' };
    expect(() => assertFixtureDatabase(env)).toThrow();
    expect(() => assertFixtureDatabase({ ...env, CI: 'true' })).not.toThrow();
  });

  it.each([
    ['development', localCodex],
    ['production', localCodex],
    ['test', 'postgresql://test@127.0.0.1:5434/auction_imaniprima_dev'],
    ['test', 'postgresql://test@127.0.0.1:5435/auction_imaniprima_uat'],
    ['test', 'postgresql://test@remote.example:5434/auction_imaniprima_codex'],
    ['test', 'postgresql://test@127.0.0.1:5435/auction_imaniprima_codex'],
    ['test', 'postgresql://test@127.0.0.1:5434/auction_imaniprima_integration'],
    ['test', `${localCodex.replace('schema=public', 'schema=demo')}`],
    ['test', `${localCodex}&schema=demo`],
    ['test', 'https://127.0.0.1:5434/auction_imaniprima_codex'],
    ['test', undefined],
    ['test', 'not-a-url']
  ])('rejects unsafe fixture environment %s / %s', (NODE_ENV, DATABASE_URL) => {
    expect(() => assertFixtureDatabase({ NODE_ENV, DATABASE_URL })).toThrow();
  });

  it('limits the Codex runner more narrowly than the shared fixture guard', () => {
    expect(assertCodexDatabaseUrl(localCodex).pathname).toBe('/auction_imaniprima_codex');
    expect(() =>
      assertCodexDatabaseUrl('postgresql://test@127.0.0.1:5435/auction_imaniprima_integration')
    ).toThrow();
    expect(() => assertCodexDatabaseUrl(`${localCodex}&options=unexpected`)).toThrow();
  });

  it('uses the explicit IPv4 loopback where Docker publishes the local database', () => {
    expect(assertCodexDatabaseUrl(localCodex.replace('127.0.0.1', 'localhost')).hostname).toBe('127.0.0.1');
  });

  it('configures database validation before any integration test module is loaded', () => {
    const config = require('../../jest.integration.config');
    expect(config.setupFiles).toEqual(['<rootDir>/integration-tests/support/assert-database.js']);
    expect(config.testMatch).toEqual(['**/integration-tests/**/*.test.js']);
  });
});

describe('Codex runner preflight and cleanup', () => {
  let admin;
  beforeEach(() => {
    jest.clearAllMocks();
    fs.readFileSync.mockReturnValue(`DATABASE_URL=${localCodex}\n`);
    fs.statSync.mockReturnValue({ isFile: () => true });
    spawnSync.mockReturnValue({ status: 0 });
    admin = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ acquired: true }])
        .mockResolvedValueOnce([]),
      $executeRawUnsafe: jest.fn().mockResolvedValue(1),
      $disconnect: jest.fn().mockResolvedValue()
    };
    PrismaClient.mockReturnValue(admin);
  });

  it('rejects the main database before connecting, creating files or spawning migration/test commands', async () => {
    fs.readFileSync.mockReturnValue('DATABASE_URL=postgresql://test@127.0.0.1:5434/auction_imaniprima_dev\n');
    await expect(main([])).rejects.toThrow();
    expect(PrismaClient).not.toHaveBeenCalled();
    expect(fs.mkdirSync).not.toHaveBeenCalled();
    expect(spawnSync).not.toHaveBeenCalled();
  });

  it('does not touch the database when file selection is invalid', async () => {
    await expect(main(['--test-file', '../escape.test.js'])).rejects.toThrow();
    expect(PrismaClient).not.toHaveBeenCalled();
    expect(spawnSync).not.toHaveBeenCalled();
  });

  it('refuses concurrent runs and releases its connection without migrating', async () => {
    admin.$queryRaw.mockReset().mockResolvedValueOnce([{ acquired: false }]);
    await expect(main([])).rejects.toThrow('already active');
    expect(admin.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(spawnSync).not.toHaveBeenCalled();
    expect(admin.$disconnect).toHaveBeenCalledTimes(1);
  });

  it('creates only the Codex database and runs serial tests with local isolated storage', async () => {
    const output = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      await main(['--test-file', 'pricing-payment-matrix.test.js']);
    } finally {
      output.mockRestore();
    }
    expect(admin.$executeRawUnsafe).toHaveBeenCalledWith('CREATE DATABASE auction_imaniprima_codex');
    expect(spawnSync).toHaveBeenCalledTimes(2);
    const [command, args, options] = spawnSync.mock.calls[1];
    expect(command).toBe(process.execPath);
    expect(args).toEqual(
      expect.arrayContaining(['--runInBand', '--json', '--runTestsByPath', 'jest.integration.config.js'])
    );
    expect(args.at(-1)).toBe(
      path.resolve(__dirname, '../../integration-tests/pricing-payment-matrix.test.js')
    );
    expect(options.env).toMatchObject({
      NODE_ENV: 'test',
      DATABASE_URL: localCodex,
      STORAGE_PROVIDER: 'local'
    });
    expect(options.env.UPLOAD_ROOT).toContain(path.join('test-results', 'codex-integration'));
    expect(options.env.UPLOAD_ROOT.endsWith(`${path.sep}uploads`)).toBe(true);
    expect(admin.$disconnect).toHaveBeenCalledTimes(1);
  });

  it('preserves an existing Codex database and releases the lock connection on migration failure', async () => {
    admin.$queryRaw
      .mockReset()
      .mockResolvedValueOnce([{ acquired: true }])
      .mockResolvedValueOnce([{ datname: 'auction_imaniprima_codex' }]);
    spawnSync.mockReturnValue({ status: 1 });
    await expect(main([])).rejects.toThrow('command failed');
    expect(admin.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(spawnSync).toHaveBeenCalledTimes(1);
    expect(admin.$disconnect).toHaveBeenCalledTimes(1);
  });
});
