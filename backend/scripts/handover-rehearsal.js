const { prepare, load, refreshImages } = require('./handover/config');
const { compose, up } = require('./handover/docker');
const { backup, restore } = require('./handover/backup');
const { smoke } = require('./handover/smoke');
const { lifecycle } = require('./handover/lifecycle');
const { integration } = require('./handover/integration');
const { permissions, verifyRestore } = require('./handover/verification');
const { scan } = require('./handover/image-scan');
const { rollback } = require('./handover/rollback');
const { sourceScan } = require('./handover/source-scan');
const { publicSmoke } = require('./handover/public-smoke');

async function main() {
  const [action, input] = process.argv.slice(2);
  if (action === 'prepare') {
    const config = prepare();
    console.log(
      JSON.stringify({
        project: config.project,
        directory: config.directory,
        url: config.variables.FRONTEND_BASE_URL
      })
    );
    return;
  }
  const config = load();
  if (action === 'up') console.log(JSON.stringify(up(config)));
  else if (action === 'refresh-images') refreshImages(config);
  else if (action === 'smoke') console.log(JSON.stringify(await smoke(config)));
  else if (action === 'lifecycle') console.log(JSON.stringify(await lifecycle(config)));
  else if (action === 'integration') console.log(JSON.stringify(integration(config)));
  else if (action === 'permissions') console.log(JSON.stringify(permissions(config)));
  else if (action === 'verify-restore') console.log(JSON.stringify(await verifyRestore(config, input)));
  else if (action === 'scan') console.log(JSON.stringify(scan(config)));
  else if (action === 'source-scan') console.log(JSON.stringify(sourceScan(config)));
  else if (action === 'public-smoke')
    console.log(
      JSON.stringify(
        await publicSmoke(config, {
          binary: process.env.HANDOVER_CLOUDFLARED_BINARY,
          binarySha256: process.env.HANDOVER_CLOUDFLARED_SHA256
        })
      )
    );
  else if (action === 'rollback') console.log(JSON.stringify(await rollback(config, input)));
  else if (action === 'backup') console.log('BACKUP=' + backup(config));
  else if (action === 'restore') console.log(JSON.stringify(restore(config, input)));
  else if (action === 'status') console.log(compose(config, ['ps', '--all']));
  else if (action === 'stop') compose(config, ['stop']);
  else
    throw new Error(
      'Use prepare, refresh-images, up, smoke, lifecycle, public-smoke, integration, permissions, scan, source-scan, rollback IMAGE_ID, backup, restore BACKUP_PATH, verify-restore PROJECT, status or stop'
    );
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
