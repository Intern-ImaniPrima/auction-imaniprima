function assertFixtureDatabase(env = process.env) {
  const database = new URL(env.DATABASE_URL);
  const localIntegration =
    ['5435', '5436'].includes(database.port) && database.pathname === '/auction_imaniprima_integration';
  const isolatedCodex = database.port === '5434' && database.pathname === '/auction_imaniprima_codex';
  const trackingQa =
    database.port === '5435' && database.pathname === '/auction_tracking_workflow_integration';
  const isolatedCi = env.CI === 'true' && database.port === '5432' && database.pathname === '/auction_ci';
  if (
    env.NODE_ENV !== 'test' ||
    !['postgres:', 'postgresql:'].includes(database.protocol) ||
    !['localhost', '127.0.0.1'].includes(database.hostname) ||
    database.searchParams.getAll('schema').length > 1 ||
    ![null, 'public'].includes(database.searchParams.get('schema')) ||
    !(localIntegration || isolatedCodex || isolatedCi || trackingQa)
  )
    throw new Error('Fixtures are restricted to the dedicated integration, Codex or isolated CI database');
}

async function assignFixtureRoles(prisma, pairs) {
  assertFixtureDatabase();
  for (const [userId, name] of pairs) {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.email.endsWith('@example.test'))
      throw new Error('Only synthetic fixture accounts may be assigned roles');
    const role = await prisma.role.upsert({ where: { name }, create: { name }, update: {} });
    await prisma.userRole.createMany({ data: [{ userId, roleId: role.id }], skipDuplicates: true });
  }
}

module.exports = { assignFixtureRoles, assertFixtureDatabase };
