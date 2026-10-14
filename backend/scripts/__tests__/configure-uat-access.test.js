const {
  adminDeniedResult,
  cleanupObjects,
  databaseUrl,
  deniedDatabase,
  deniedStorage,
  storagePolicy,
  validateConfig
} = require('../configure-uat-access');
const { PutObjectCommand } = require('@aws-sdk/client-s3');

function config() {
  return {
    COMPOSE_PROJECT_NAME: 'auction_imaniprima_uat',
    POSTGRES_DB: 'auction_imaniprima_uat',
    POSTGRES_USER: 'auction_uat',
    POSTGRES_PORT: '5435',
    FRONTEND_PORT: '4402',
    S3_BUCKET: 'auction-imaniprima-uat',
    MINIO_ROOT_USER: 'root-test-only',
    POSTGRES_PASSWORD: 'test-only-admin',
    MINIO_ROOT_PASSWORD: 'test-only-storage-admin',
    DB_RUNTIME_PASSWORD: 'a'.repeat(64),
    DB_MIGRATION_PASSWORD: 'b'.repeat(64),
    S3_RUNTIME_ACCESS_KEY_ID: `uatapp${'c'.repeat(16)}`,
    S3_RUNTIME_SECRET_ACCESS_KEY: 'd'.repeat(64)
  };
}

describe('UAT least-privilege provisioning guards', () => {
  it('accepts isolated UAT with distinct runtime and administration identities', () => {
    expect(() => validateConfig(config())).not.toThrow();
  });
  it.each([
    ['COMPOSE_PROJECT_NAME', 'auction_imaniprima'],
    ['POSTGRES_DB', 'auction_imaniprima_dev'],
    ['POSTGRES_USER', 'other'],
    ['POSTGRES_PORT', '5434'],
    ['FRONTEND_PORT', '4200'],
    ['S3_BUCKET', 'production-bucket'],
    ['DB_RUNTIME_PASSWORD', 'weak'],
    ['DB_MIGRATION_PASSWORD', ''],
    ['S3_RUNTIME_ACCESS_KEY_ID', 'root'],
    ['S3_RUNTIME_SECRET_ACCESS_KEY', 'weak']
  ])('rejects an unsafe %s value', (key, value) => {
    expect(() => validateConfig({ ...config(), [key]: value })).toThrow();
  });
  it('rejects credential reuse instead of rotating existing identities', () => {
    const value = config();
    value.DB_MIGRATION_PASSWORD = value.DB_RUNTIME_PASSWORD;
    expect(() => validateConfig(value)).toThrow('must be distinct');
  });
  it('allows validating pre-provisioning configuration without generated secrets', () => {
    const value = config();
    delete value.DB_RUNTIME_PASSWORD;
    expect(() => validateConfig(value, false)).not.toThrow();
    expect(() => validateConfig(value)).toThrow();
  });
  it('generates only the bucket and object operations required by the application', () => {
    const policy = storagePolicy('auction-imaniprima-uat');
    expect(policy.Statement).toEqual([
      {
        Effect: 'Allow',
        Action: ['s3:GetBucketLocation', 's3:ListBucket'],
        Resource: ['arn:aws:s3:::auction-imaniprima-uat']
      },
      {
        Effect: 'Allow',
        Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
        Resource: [
          'arn:aws:s3:::auction-imaniprima-uat/listings/*',
          'arn:aws:s3:::auction-imaniprima-uat/verifications/*',
          'arn:aws:s3:::auction-imaniprima-uat/fulfillment-evidence/*'
        ]
      }
    ]);
    expect(JSON.stringify(policy)).not.toContain('admin:');
    expect(JSON.stringify(policy)).not.toContain('s3:*');
  });
  it.each(['*', 'bucket/path', 'bucket?query', ''])('rejects unsafe policy resource %s', (bucket) => {
    expect(() => storagePolicy(bucket)).toThrow();
  });
  it('builds separate migration and runtime database URLs without accepting arbitrary roles', () => {
    const value = config();
    expect(new URL(databaseUrl(value, 'auction_uat_runtime')).username).toBe('auction_uat_runtime');
    expect(new URL(databaseUrl(value, 'auction_uat_migrator')).password).toBe(value.DB_MIGRATION_PASSWORD);
    expect(() => databaseUrl(value, 'auction_uat')).toThrow('Unsupported database identity');
  });
});

describe('Fail-closed negative access probes', () => {
  it('attempts all temporary object cleanup even if one deletion fails', async () => {
    const storage = {
      send: jest.fn().mockRejectedValueOnce(new Error('secret details')).mockResolvedValue({})
    };
    await expect(cleanupObjects(storage, 'test-only', ['private-key-a', 'private-key-b'])).rejects.toThrow(
      'Temporary storage probe cleanup failed'
    );
    expect(storage.send).toHaveBeenCalledTimes(2);
  });
  it('cleans exactly the temporary object keys supplied by the drill', async () => {
    const storage = { send: jest.fn().mockResolvedValue({}) };
    await expect(cleanupObjects(storage, 'test-only', ['listings/probe'])).resolves.toBeUndefined();
    expect(storage.send.mock.calls[0][0].input).toEqual({ Bucket: 'test-only', Key: 'listings/probe' });
  });
  it('accepts only PostgreSQL permission denial, not unrelated database errors', async () => {
    const database = { $transaction: jest.fn().mockRejectedValue({ meta: { code: '42501' } }) };
    await expect(deniedDatabase(database, 'CREATE TABLE denied(id int)')).resolves.toBeUndefined();
    database.$transaction.mockRejectedValue({ meta: { code: '23505' } });
    await expect(deniedDatabase(database, 'CREATE TABLE denied(id int)')).rejects.toThrow(
      'permission denied'
    );
  });
  it('throws inside a transaction to force rollback if a prohibited statement is allowed', async () => {
    const transaction = { $executeRawUnsafe: jest.fn().mockResolvedValue(0) };
    const database = { $transaction: jest.fn(async (callback) => callback(transaction)) };
    await expect(deniedDatabase(database, 'CREATE TABLE denied(id int)')).rejects.toThrow(
      'permission denied'
    );
    expect(transaction.$executeRawUnsafe).toHaveBeenCalledWith('CREATE TABLE denied(id int)');
  });
  it('accepts only S3 AccessDenied, not network errors or missing resources', async () => {
    const storage = {
      send: jest.fn().mockRejectedValue({ name: 'AccessDenied', $metadata: { httpStatusCode: 403 } })
    };
    const command = new PutObjectCommand({ Bucket: 'test-only', Key: 'denied' });
    await expect(deniedStorage(storage, command)).resolves.toBeUndefined();
    storage.send.mockRejectedValue({ name: 'NoSuchBucket', $metadata: { httpStatusCode: 404 } });
    await expect(deniedStorage(storage, command)).rejects.toThrow('AccessDenied');
    storage.send.mockRejectedValue(new Error('Timeout'));
    await expect(deniedStorage(storage, command)).rejects.toThrow('AccessDenied');
  });
  it('fails when a prohibited S3 operation succeeds', async () => {
    await expect(
      deniedStorage({ send: jest.fn().mockResolvedValue({}) }, new PutObjectCommand({}))
    ).rejects.toThrow('AccessDenied');
  });
  it('reads the mc JSON error result even when its process returns exit zero', () => {
    expect(
      adminDeniedResult({ status: 0, stdout: JSON.stringify({ status: 'error', error: 'Access Denied.' }) })
    ).toBe(true);
  });
  it.each([
    { status: 0, stdout: JSON.stringify({ status: 'success' }) },
    { status: 1, stdout: JSON.stringify({ status: 'error', error: 'Connection refused' }) },
    { status: 1, stdout: 'Access Denied.' },
    { status: null, error: new Error('Timeout'), stdout: '' }
  ])('does not count unrelated mc failures as security passes', (result) => {
    expect(adminDeniedResult(result)).toBe(false);
  });
});
