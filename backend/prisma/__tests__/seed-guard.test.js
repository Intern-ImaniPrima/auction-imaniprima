const path = require('path');
const { spawnSync } = require('child_process');
const { seedRefusal } = require('../seed-guard');

describe('demo seed guard (ASVS V6.3.2, review finding P1)', () => {
  it.each([
    ['explicit public in production', { NODE_ENV: 'production', DEPLOYMENT_PROFILE: 'public' }],
    ['explicit public in development', { NODE_ENV: 'development', DEPLOYMENT_PROFILE: 'public' }],
    ['unset profile in production (effective public)', { NODE_ENV: 'production' }],
    ['empty profile in production (effective public)', { NODE_ENV: 'production', DEPLOYMENT_PROFILE: '' }],
    ['blank profile in production', { NODE_ENV: 'production', DEPLOYMENT_PROFILE: '   ' }],
    ['unknown profile', { NODE_ENV: 'development', DEPLOYMENT_PROFILE: 'staging' }],
    ['unknown NODE_ENV without profile', { NODE_ENV: 'staging' }]
  ])('refuses %s', (_label, env) => {
    expect(seedRefusal(env)).toMatch(/Seed demo ditolak/);
  });

  it.each([
    [
      'local-uat in production (container UAT stack)',
      { NODE_ENV: 'production', DEPLOYMENT_PROFILE: 'local-uat' }
    ],
    ['no profile in development', { NODE_ENV: 'development' }],
    ['no profile in test', { NODE_ENV: 'test' }],
    ['no profile and no NODE_ENV', {}]
  ])('allows %s', (_label, env) => {
    expect(seedRefusal(env)).toBeNull();
  });

  it('stops seed.js before any database work on an effective public profile', () => {
    const env = { ...process.env, NODE_ENV: 'production', DATABASE_URL: 'postgresql://invalid:1/none' };
    delete env.DEPLOYMENT_PROFILE;
    const result = spawnSync(process.execPath, [path.join(__dirname, '..', 'seed.js')], {
      env,
      encoding: 'utf8',
      timeout: 20_000
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Seed demo ditolak pada profil "public"/);
  });
});
