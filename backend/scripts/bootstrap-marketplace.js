const { z } = require('zod');

const definitions = [
  ['NUMERIC_SPEC', 'Spesifikasi angka', 'NUMBER'],
  ['TEXT_SPEC', 'Spesifikasi teks', 'TEXT'],
  ['SINGLE_SELECT_SPEC', 'Pilihan tunggal', 'SINGLE_SELECT'],
  ['DURATION_UNIT', 'Satuan durasi', 'TEXT'],
  ['LOCATION', 'Lokasi', 'LOCATION'],
  ['DIMENSION', 'Dimensi', 'DIMENSION'],
  ['BOOLEAN_SPEC', 'Ya atau tidak', 'BOOLEAN']
];

async function bootstrap(client, adminEmail) {
  if (adminEmail && !z.email().safeParse(adminEmail).success)
    throw new Error('A valid verified Admin email is required');
  return client.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261110, 9)`;
    for (const name of ['ADMIN', 'BUYER', 'VENDOR'])
      await tx.role.upsert({ where: { name }, create: { name }, update: {} });
    for (const [code, name, valueType] of definitions) {
      const existing = await tx.attributeType.upsert({
        where: { code },
        create: { code, name, valueType },
        update: {}
      });
      if (existing.valueType !== valueType)
        throw new Error('Existing attribute registry conflicts with the reviewed definition');
    }
    await require('../src/modules/marketplace-config/marketplace-config.service').ensureConfig(tx);
    let promoted = false;
    if (adminEmail) {
      const user = await tx.user.findUnique({
        where: { email: adminEmail },
        include: { roles: { include: { role: true } } }
      });
      if (!user || user.status !== 'ACTIVE' || !user.emailVerifiedAt)
        throw new Error('First Admin must be an active, email-verified account');
      const names = user.roles.map((item) => item.role.name);
      if (!names.includes('ADMIN')) {
        if (names.length !== 1 || names[0] !== 'BUYER')
          throw new Error('Use a dedicated account, not a Seller account');
        if (await tx.userRole.findFirst({ where: { role: { name: 'ADMIN' } } }))
          throw new Error('First-Admin bootstrap is closed because an Admin already exists');
        const role = await tx.role.findUniqueOrThrow({ where: { name: 'ADMIN' } });
        await tx.userRole.deleteMany({ where: { userId: user.id } });
        await tx.userRole.create({ data: { userId: user.id, roleId: role.id } });
        await tx.refreshToken.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: new Date() }
        });
        await require('../src/modules/audit-logs/audit-log.service').create(
          {
            actorId: null,
            action: 'FIRST_ADMIN_BOOTSTRAPPED',
            entityType: 'USER',
            entityId: user.id,
            metadata: { source: 'OPERATOR_CLI', previousSessionsRevoked: true }
          },
          tx
        );
        promoted = true;
      }
    }
    return {
      roles: 3,
      attributeTypes: definitions.length,
      demoAccountsCreated: 0,
      firstAdminPromoted: promoted
    };
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.includes('--apply'))
    throw new Error('Explicit --apply and --database-name marketplace are required');
  const value = (name) => {
    const at = args.indexOf(name);
    return at < 0 ? null : args[at + 1];
  };
  const secrets = require('./start-deployment').readDeploymentSecrets(process.env.DEPLOYMENT_SECRETS_FILE);
  const database = new URL(secrets.DATABASE_URL);
  if (value('--database-name') !== 'marketplace' || database.pathname !== '/marketplace')
    throw new Error('Unexpected deployment database; refusing bootstrap');
  Object.assign(process.env, secrets);
  const { PrismaClient } = require('@prisma/client');
  const client = new PrismaClient({ datasources: { db: { url: secrets.DATABASE_URL } } });
  try {
    console.log(JSON.stringify(await bootstrap(client, value('--admin-email'))));
  } finally {
    await client.$disconnect();
  }
}
if (require.main === module)
  main().catch(() => {
    console.error('Marketplace bootstrap failed; check the explicit target, registry and verified account.');
    process.exitCode = 1;
  });
module.exports = { bootstrap };
