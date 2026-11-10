const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { docker, compose, sql, service } = require('./docker');
const { snapshot } = require('./backup');

async function rollback(config, previousImage) {
  assert.equal(config.project, 'auction_handover_rehearsal');
  assert.match(previousImage || '', /^sha256:[a-f0-9]{64}$/);
  const beforeImage = service(config, 'backend').Image;
  assert.notEqual(previousImage, beforeImage, 'Rollback needs a distinct, locally available image');
  docker(config, ['image', 'inspect', previousImage]);
  const financialState = () =>
    Object.fromEntries(
      Object.entries(snapshot(config)).filter(([name]) =>
        /^(payments|wallets|wallet_transactions|orders|rental_orders|_prisma_migrations)$/.test(name)
      )
    );
  const before = financialState();
  assert(Object.keys(before).length >= 5);
  const migrations = sql(config, 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL');
  const override = path.join(config.directory, 'rollback.override.json');
  fs.writeFileSync(override, JSON.stringify({ services: { backend: { image: previousImage } } }));
  let rolledBack = false;
  try {
    compose(config, ['-f', override, 'up', '-d', '--no-deps', '--wait', '--wait-timeout', '120', 'backend']);
    assert.equal(service(config, 'backend').Image, previousImage);
    const health = await fetch(config.variables.FRONTEND_BASE_URL + '/api/v1/health/ready');
    assert.equal(health.status, 200);
    assert.deepEqual(financialState(), before, 'Financial records changed during image-only rollback');
    assert.equal(
      sql(config, 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL'),
      migrations
    );
    rolledBack = true;
  } finally {
    compose(config, ['up', '-d', '--no-deps', '--wait', '--wait-timeout', '120', 'backend']);
    assert.equal(service(config, 'backend').Image, beforeImage);
  }
  assert.deepEqual(
    financialState(),
    before,
    'Financial records changed after returning to the current image'
  );
  const result = {
    imageRollbackPassed: rolledBack,
    returnedToCurrentImage: true,
    financialRecordsUnchanged: true,
    databaseRollbackPerformed: false,
    beforeImage,
    previousImage,
    scope:
      'Packaging-only downgrade at the same business source baseline; not proof for arbitrary older schemas',
    checkedAt: new Date().toISOString()
  };
  fs.writeFileSync(path.join(config.directory, 'rollback.json'), JSON.stringify(result, null, 2));
  return result;
}

module.exports = { rollback };
