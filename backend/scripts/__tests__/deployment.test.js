const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');
const { spawnSync } = require('node:child_process');
const { readDeploymentSecrets } = require('../start-deployment');

describe('Deployment secret and network boundaries', () => {
  let directory;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'marketplace-secrets-'));
  });
  afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));
  function file(text) {
    const filename = path.join(directory, 'backend.env');
    fs.writeFileSync(filename, text);
    return filename;
  }
  it('loads database and key material without allowing configuration or execution overrides', () => {
    const values = {
      DATABASE_URL: 'postgresql://runtime:secret@postgres:5432/marketplace',
      JWT_ACCESS_SECRET: 'a'.repeat(40)
    };
    expect(
      readDeploymentSecrets(
        file(
          Object.entries(values)
            .map(([k, v]) => `${k}=${v}`)
            .join('\n')
        )
      )
    ).toEqual(values);
  });
  it.each(['NODE_OPTIONS', 'NODE_ENV', 'DEPLOYMENT_PROFILE', 'PORT'])(
    'rejects %s from the secret mount',
    (name) => {
      expect(() =>
        readDeploymentSecrets(
          file(`DATABASE_URL=postgresql://runtime:secret@postgres/marketplace\n${name}=override`)
        )
      ).toThrow('unsupported fields');
    }
  );
  it.each(['', 'http://user:secret@example.test/db', 'postgresql://user@postgres/db', 'not-a-database'])(
    'rejects an invalid database URL without printing it',
    (url) => {
      expect(() => readDeploymentSecrets(file(`DATABASE_URL=${url}`))).toThrow(/configuration|fields/);
    }
  );
  it('requires an absolute, small regular file', () => {
    expect(() => readDeploymentSecrets('backend.env')).toThrow('absolute');
    expect(() => readDeploymentSecrets(directory)).toThrow('Invalid');
    expect(() => readDeploymentSecrets(file('x'.repeat(33000)))).toThrow('Invalid');
  });
  it('actually invokes the migration CLI and fails rather than silently succeeding on an unreachable database', () => {
    const secret = file('DATABASE_URL=postgresql://runtime:secret@127.0.0.1:1/marketplace?connect_timeout=1');
    const result = spawnSync(
      process.execPath,
      [path.resolve(__dirname, '../start-deployment.js'), 'migrate'],
      {
        env: { ...process.env, DEPLOYMENT_SECRETS_FILE: secret },
        encoding: 'utf8',
        timeout: 15000
      }
    );
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Deployment startup failed');
  });
  it('ships no MinIO, exposed database, API, antivirus or SMTP port in the deployment compose', () => {
    const root = path.resolve(__dirname, '../../..');
    const compose = yaml.load(fs.readFileSync(path.join(root, 'docker-compose.handover.yml'), 'utf8'));
    expect(Object.keys(compose.services).some((name) => /minio/i.test(name))).toBe(false);
    for (const [name, service] of Object.entries(compose.services)) {
      if (name !== 'frontend') expect(service.ports).toBeUndefined();
      expect(Object.keys(service.environment || {})).not.toContain('DATABASE_URL');
      expect(Object.keys(service.environment || {})).not.toContain('POSTGRES_PASSWORD');
    }
    expect(compose.services.frontend.ports[0]).toMatch(/^127\.0\.0\.1:/);
    expect(compose.services.backend.environment.DEPLOYMENT_PROFILE).toBe('${DEPLOYMENT_PROFILE:-public}');
    expect(compose.services.backend.environment.STORAGE_PROVIDER).toBe('${STORAGE_PROVIDER:-s3}');
    expect(compose.services.backend.environment.UPLOAD_SCAN_PROVIDER).toBe('clamav');
    expect(compose.services.backend.cap_drop).toContain('ALL');
    expect(compose.services.backend.read_only).toBe(true);
    expect(compose.services.migrate.command).toEqual(['node', 'scripts/start-deployment.js', 'migrate']);
    expect(compose.services.frontend.secrets).toBeUndefined();
    const nginx = fs.readFileSync(path.join(root, 'frontend/nginx.conf'), 'utf8');
    expect(nginx.match(/proxy_set_header X-Forwarded-Proto \$\{UPSTREAM_SCHEME\};/g)).toHaveLength(3);
    expect(nginx).not.toContain('$http_x_forwarded_proto');
    expect(fs.readFileSync(path.join(root, 'deploy/.gitattributes'), 'utf8')).toContain('*.sh text eol=lf');
    for (const name of ['access.sh', 'antivirus-start.sh', 'refresh-lock.sh'])
      expect(fs.readFileSync(path.join(root, 'deploy', name), 'utf8')).not.toContain('\r');
  });
});
