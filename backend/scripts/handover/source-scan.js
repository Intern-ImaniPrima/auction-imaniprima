const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { root } = require('./config');
const { docker } = require('./docker');

function sourceScan(config) {
  const directory = path.join(config.directory, 'source-scan-' + crypto.randomBytes(4).toString('hex'));
  const source = path.join(directory, 'source');
  fs.mkdirSync(source, { recursive: true });
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true
  })
    .split('\0')
    .filter(Boolean);
  for (const name of files) {
    if (name.split(/[\\/]/).includes('..') || path.isAbsolute(name)) throw new Error('Invalid source path');
    const filename = path.join(root, name);
    if (!fs.existsSync(filename)) continue;
    if (!fs.lstatSync(filename).isFile()) throw new Error('Source scan accepts regular source files only');
    const target = path.join(source, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(filename, target);
  }
  const mounts = [
    '--mount',
    `type=bind,source=${source},target=/src,readonly`,
    '--mount',
    `type=bind,source=${directory},target=/reports`
  ];
  docker(config, [
    'run',
    '--rm',
    ...mounts,
    'ghcr.io/gitleaks/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f',
    'dir',
    '--redact',
    '--no-banner',
    '--report-format',
    'json',
    '--report-path',
    '/reports/gitleaks.json',
    '/src'
  ]);
  docker(config, [
    'run',
    '--rm',
    ...mounts,
    '-w',
    '/src',
    'semgrep/semgrep:1.164.0@sha256:207983631beecdbe7fa29196c7f4a7a5f29033933cdb76c687ce4a672e07618d',
    'semgrep',
    'scan',
    '--config',
    'security/semgrep/security.yml',
    '--metrics=off',
    '--disable-version-check',
    '--strict',
    '--error',
    '--jobs',
    '2',
    '--timeout',
    '10',
    '--timeout-threshold',
    '1',
    '--exclude',
    '**/__tests__/**',
    '--exclude',
    '**/*.spec.ts',
    '--json',
    '--output',
    '/reports/semgrep.json',
    'backend/src',
    'frontend/src',
    'backend/scripts/handover',
    'backend/scripts/handover-rehearsal.js',
    'backend/scripts/bootstrap-marketplace.js',
    'backend/scripts/generate-security-checklist.js',
    'backend/scripts/start-deployment.js'
  ]);
  const sast = JSON.parse(fs.readFileSync(path.join(directory, 'semgrep.json'), 'utf8'));
  const secrets = JSON.parse(fs.readFileSync(path.join(directory, 'gitleaks.json'), 'utf8'));
  if (sast.errors.length || sast.results.length || secrets.length)
    throw new Error('Source security gate failed');
  const result = {
    passed: true,
    sourceFiles: files.length,
    sastFindings: 0,
    secretFindings: 0,
    scope:
      'Current tracked and new nonignored files for secrets; application plus new deployment tools for SAST. Not Git history or ignored private files.',
    checkedAt: new Date().toISOString(),
    reportDirectory: directory
  };
  fs.writeFileSync(path.join(config.directory, 'source-scan.json'), JSON.stringify(result, null, 2));
  return result;
}

module.exports = { sourceScan };
