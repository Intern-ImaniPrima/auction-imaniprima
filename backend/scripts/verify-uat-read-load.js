const fs = require('node:fs/promises');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { randomUUID } = require('node:crypto');

const origin = 'http://127.0.0.1:4402';
const output = path.resolve(__dirname, '../test-results/read-load', `${randomUUID()}.json`);
const report = {
  startedAt: new Date().toISOString(),
  origin,
  profile: 'local-uat-read-smoke',
  concurrentClients: 10,
  requestsPerClient: 20,
  status: 'running'
};

async function main() {
  const ready = await fetch(`${origin}/api/v1/health/ready`, { signal: AbortSignal.timeout(15000) });
  if (!ready.ok) throw new Error('Dedicated UAT is not ready');
  const response = await fetch(`${origin}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'buyer1@imaniprima.local', password: 'ImaniPrima@2026' }),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok)
    throw new Error(`UAT fixture login HTTP ${response.status()}; do not bypass rate limiting`);
  const session = (await response.json()).data;
  const samples = [];
  const statuses = {};
  const started = performance.now();
  const clients = Array.from({ length: report.concurrentClients }, async () => {
    for (let index = 0; index < report.requestsPerClient; index++) {
      const start = performance.now();
      let status = 'network-error';
      try {
        const result = await fetch(`${origin}/api/v1/rentals/catalog?limit=12`, {
          headers: { Authorization: `Bearer ${session.tokens.accessToken}` },
          signal: AbortSignal.timeout(15000)
        });
        const payload = await result.json();
        status =
          result.ok && Array.isArray(payload.data?.items)
            ? String(result.status)
            : `invalid-${result.status}`;
      } catch {
        /* Count network errors without logging response bodies or credentials. */
      }
      samples.push(performance.now() - start);
      statuses[status] = (statuses[status] || 0) + 1;
    }
  });
  await Promise.all(clients);
  samples.sort((a, b) => a - b);
  const percentile = (fraction) => Math.round(samples[Math.ceil(samples.length * fraction) - 1]);
  report.elapsedMs = Math.round(performance.now() - started);
  report.requests = samples.length;
  report.statuses = statuses;
  report.latencyMs = { p50: percentile(0.5), p95: percentile(0.95), max: Math.round(samples.at(-1)) };
  report.budget = {
    p95Ms: 2000,
    basis: 'Local regression smoke only; not an agreed production capacity/SLO.'
  };
  report.status =
    statuses['200'] === 200 && report.latencyMs.p95 <= report.budget.p95Ms ? 'passed' : 'failed';
}

main()
  .catch((error) => {
    report.status = 'failed';
    report.failure = error.message;
  })
  .finally(async () => {
    report.finishedAt = new Date().toISOString();
    await fs.mkdir(path.dirname(output), { recursive: true });
    await fs.writeFile(output, JSON.stringify(report, null, 2));
    process.stdout.write(`UAT_READ_LOAD=${report.status.toUpperCase()} REPORT=${output}\n`);
    if (report.latencyMs)
      process.stdout.write(`REQUESTS=${report.requests} P95_MS=${report.latencyMs.p95}\n`);
    if (report.status !== 'passed') process.exitCode = 1;
  });
