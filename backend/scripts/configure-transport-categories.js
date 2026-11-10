const { isDeepStrictEqual } = require('node:util');
const path = require('node:path');
const { resolveProfiles } = require('./transport-category-profiles');

function assertDatabase(value, allowMain = false) {
  const url = new URL(value);
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    url.port !== '5434' ||
    !['/auction_imaniprima_codex', ...(allowMain ? ['/auction_imaniprima_dev'] : [])].includes(
      url.pathname
    ) ||
    [...url.searchParams.keys()].some((key) => key !== 'schema') ||
    url.searchParams.getAll('schema').length > 1 ||
    ![null, 'public'].includes(url.searchParams.get('schema'))
  ) {
    throw new Error(
      'Category configuration is restricted to the dedicated local database; main requires --allow-main-config.'
    );
  }
  return url.pathname.slice(1);
}

function parseOptions(argv) {
  const options = { apply: false, allowMain: false, actorId: null };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--apply') options.apply = true;
    else if (argv[index] === '--allow-main-config') options.allowMain = true;
    else if (argv[index] === '--actor-id') {
      options.actorId = argv[++index];
      if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(options.actorId || ''))
        throw new Error('actor-id must be a UUID');
    } else throw new Error('Unsupported category configuration option');
  }
  if (options.apply && !options.actorId) throw new Error('--apply requires an active admin --actor-id');
  return options;
}

function matches(existing, profile) {
  if (
    existing.name !== profile.category.name ||
    existing.durationUnit !== profile.category.durationUnit ||
    existing.status !== 'ACTIVE'
  )
    return false;
  const active = existing.attributes.filter((slot) => slot.isActive);
  return (
    active.length === profile.attributes.length &&
    profile.attributes.every((expected) => {
      const actual = active.find((slot) => slot.label === expected.label);
      return (
        actual &&
        ['attributeTypeId', 'isRequired', 'isFilterable', 'sortOrder'].every(
          (key) => actual[key] === expected[key]
        ) &&
        isDeepStrictEqual(actual.options || null, expected.options || null) &&
        isDeepStrictEqual(actual.validation || null, expected.validation || null)
      );
    })
  );
}

async function configure(client, options = {}) {
  return client.$transaction(async (tx) => {
    if (options.apply) {
      const actor = await tx.user.findUnique({
        where: { id: options.actorId },
        include: { roles: { include: { role: true } } }
      });
      if (!actor || actor.status !== 'ACTIVE' || !actor.roles.some((entry) => entry.role.name === 'ADMIN'))
        throw new Error('The actor must be an active administrator');
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20301030, 15)`;
    } else await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const profiles = resolveProfiles(await tx.attributeType.findMany({ where: { isActive: true } }));
    const plan = [];
    for (const profile of profiles) {
      const existing = await tx.category.findUnique({
        where: { slug: profile.category.slug },
        include: { attributes: true }
      });
      plan.push({
        profile,
        existing,
        action: existing ? (matches(existing, profile) ? 'UNCHANGED' : 'CONFLICT') : 'CREATE'
      });
    }
    if (options.apply && plan.some((item) => item.action === 'CONFLICT'))
      throw new Error(
        'Existing category differs from the profile; no categories were changed. Review manually.'
      );
    const result = [];
    for (const item of plan) {
      let id = item.existing?.id || null;
      if (options.apply && item.action === 'CREATE') {
        const created = await tx.category.create({
          data: {
            ...item.profile.category,
            attributes: { create: item.profile.attributes }
          }
        });
        id = created.id;
        await tx.auditLog.create({
          data: {
            actorId: options.actorId,
            actorRole: 'ADMIN',
            action: 'CATEGORY_CREATED',
            entityType: 'Category',
            entityId: id,
            metadata: {
              configurationProfile: item.profile.category.slug,
              attributeCount: item.profile.attributes.length,
              source: 'mentor-transport-examples-2026-10-30'
            }
          }
        });
      }
      result.push({
        slug: item.profile.category.slug,
        name: item.profile.category.name,
        id,
        action: item.action,
        attributeCount: item.profile.attributes.length
      });
    }
    return { mode: options.apply ? 'APPLY' : 'DRY_RUN', categories: result };
  });
}

async function main(argv = process.argv.slice(2)) {
  require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
  const options = parseOptions(argv);
  const database = assertDatabase(process.env.DATABASE_URL, options.allowMain);
  const { PrismaClient } = require('@prisma/client');
  const client = new PrismaClient();
  try {
    process.stdout.write(`${JSON.stringify({ database, ...(await configure(client, options)) }, null, 2)}\n`);
  } finally {
    await client.$disconnect();
  }
}

if (require.main === module)
  main().catch((error) => {
    // Prisma errors can contain connection details; only local validation messages are shown.
    process.stderr.write(
      error.constructor === Error
        ? `${error.message}\n`
        : 'Category configuration failed; no credentials were printed.\n'
    );
    process.exitCode = 1;
  });

module.exports = { assertDatabase, parseOptions, matches, configure };
