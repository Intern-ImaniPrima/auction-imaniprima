const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { docker } = require('./docker');

const scanner =
  'aquasec/trivy:0.75.0@sha256:af6acf9a6b85dfe389a1941505c0ce9efef52a4719635e1a962f022a3d855daa';

function assess(report, imageId) {
  assert.equal(report.SchemaVersion, 2, 'Unknown scanner report format');
  assert.equal(report.Metadata?.ImageID, imageId, 'Scan is for a different image');
  assert(Array.isArray(report.Results), 'Scanner returned no results');
  const vulnerabilities = report.Results.flatMap((item) => item.Vulnerabilities || []);
  const secrets = report.Results.flatMap((item) => item.Secrets || []);
  const blocking = vulnerabilities.filter((item) => ['HIGH', 'CRITICAL', 'UNKNOWN'].includes(item.Severity));
  return {
    pass: blocking.length === 0 && secrets.length === 0,
    blocking: blocking.length,
    vulnerabilities: vulnerabilities.length,
    secrets: secrets.length,
    remaining: vulnerabilities.map(({ VulnerabilityID, PkgName, Severity, FixedVersion }) => ({
      id: VulnerabilityID,
      package: PkgName,
      severity: Severity,
      fixedVersion: FixedVersion
    }))
  };
}

function scan(config) {
  const directory = path.join(config.directory, 'image-scan');
  fs.mkdirSync(directory, { recursive: true });
  const results = {};
  for (const key of [
    'BACKEND_IMAGE',
    'MIGRATE_IMAGE',
    'FRONTEND_IMAGE',
    'POSTGRES_IMAGE',
    'ANTIVIRUS_IMAGE'
  ]) {
    const reference = config.variables[key];
    const id = JSON.parse(docker(config, ['image', 'inspect', reference]))[0].Id;
    const filename = key.toLowerCase() + '.json';
    docker(config, [
      'run',
      '--rm',
      '--mount',
      'type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock,readonly',
      '--mount',
      'type=volume,source=auction_imaniprima_trivy_cache,target=/root/.cache/trivy',
      '--mount',
      `type=bind,source=${directory},target=/reports`,
      scanner,
      'image',
      '--scanners',
      'vuln,secret',
      '--format',
      'json',
      '--output',
      '/reports/' + filename,
      id
    ]);
    const report = JSON.parse(fs.readFileSync(path.join(directory, filename), 'utf8'));
    results[key] = { imageId: id, ...assess(report, id) };
  }
  const result = {
    passed: Object.values(results).every((item) => item.pass),
    scanner,
    results,
    checkedAt: new Date().toISOString()
  };
  fs.writeFileSync(path.join(config.directory, 'image-scan.json'), JSON.stringify(result, null, 2));
  if (!result.passed)
    throw new Error('Image release gate failed; see private image-scan.json (UNKNOWN is not ignored)');
  return result;
}

module.exports = { assess, scan };
