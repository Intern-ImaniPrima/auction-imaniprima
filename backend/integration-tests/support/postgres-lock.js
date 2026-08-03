function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForBlockedTableQuery(prisma, tableName, timeoutMs = 2000, minimumWaiting = 1) {
  const deadline = Date.now() + timeoutMs;
  const queryPattern = `%${tableName}%`;

  while (Date.now() < deadline) {
    const [result] = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS "waitingCount"
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND wait_event_type = 'Lock'
        AND query ILIKE ${queryPattern}
    `;

    if ((result?.waitingCount || 0) >= minimumWaiting) {
      return;
    }

    await delay(20);
  }

  throw new Error(`Timed out waiting for a blocked query on ${tableName}`);
}

module.exports = {
  waitForBlockedTableQuery
};
