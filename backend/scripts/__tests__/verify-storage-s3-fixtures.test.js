jest.mock('node:child_process', () => ({ spawnSync: jest.fn() }));
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const {
  assertBytes,
  assertContainer,
  assertDatabase,
  names,
  removeOwned,
  validateManifest
} = require('../verify-storage-s3-fixtures');
const id = '12345678-1234-4123-8123-123456789abc';
const own = names(id);
const url = `postgresql://fixture:fixture@127.0.0.1:5435/auction_storage_e2e_${id.replaceAll('-', '')}?schema=e2e_storage_s3`;
const label = 'auction.storage-fixture';

function container() {
  return {
    Name: `/${own.source}`,
    State: { Running: true },
    Config: { Labels: { [label]: id } },
    HostConfig: { NetworkMode: own.network },
    NetworkSettings: { Ports: { '9000/tcp': [{ HostIp: '127.0.0.1', HostPort: '49152' }] } },
    Mounts: [{ Destination: '/data', Name: `${own.source}-data` }]
  };
}

function manifest() {
  return {
    version: 1,
    objects: [
      { key: 'verifications/fixture.pdf', file: `${'a'.repeat(64)}.bin`, sha256: 'b'.repeat(64), bytes: 32 }
    ]
  };
}

describe('S3 fixture isolation guards', () => {
  it('accepts only the run-specific disposable database', () => {
    expect(assertDatabase(url, id)).toBe(url);
  });
  it.each([
    url.replace('5435', '5432'),
    url.replace('127.0.0.1', 'example.com'),
    url.replace('schema=e2e_storage_s3', 'schema=public'),
    `${url}&host=example.com`,
    url.replace(`auction_storage_e2e_${id.replaceAll('-', '')}`, 'auction_imaniprima_uat')
  ])('rejects a non-fixture database URL', (value) => {
    expect(() => assertDatabase(value, id)).toThrow();
  });
  it('accepts owned MinIO with only a loopback port and owned volume', () => {
    expect(assertContainer(container(), id, 'source')).toBe('http://127.0.0.1:49152');
  });
  it('uses the current published port rather than caching an endpoint across restart', () => {
    const item = container();
    expect(assertContainer(item, id, 'source')).toBe('http://127.0.0.1:49152');
    item.NetworkSettings.Ports['9000/tcp'][0].HostPort = '49153';
    expect(assertContainer(item, id, 'source')).toBe('http://127.0.0.1:49153');
  });
  it.each(['label', 'name', 'network', 'port', 'volume'])('rejects an incorrect container %s', (field) => {
    const item = container();
    if (field === 'label') item.Config.Labels[label] = 'foreign';
    if (field === 'name') item.Name = '/minio';
    if (field === 'network') item.HostConfig.NetworkMode = 'bridge';
    if (field === 'port') item.NetworkSettings.Ports['9000/tcp'][0].HostIp = '0.0.0.0';
    if (field === 'volume') item.Mounts[0].Name = 'auction_imaniprima_uat_minio_data';
    expect(() => assertContainer(item, id, 'source')).toThrow();
  });
});

describe('Fixture backup integrity', () => {
  it('accepts a bounded manifest with hashed filenames', () => {
    expect(validateManifest(manifest()).objects).toHaveLength(1);
  });
  it.each(['path', 'key', 'duplicate', 'hash', 'size'])('rejects an unsafe manifest %s', (field) => {
    const value = manifest();
    if (field === 'path') value.objects[0].file = '../secret';
    if (field === 'key') value.objects[0].key = 'verifications/../../secret';
    if (field === 'duplicate') value.objects.push({ ...value.objects[0] });
    if (field === 'hash') value.objects[0].sha256 = 'invalid';
    if (field === 'size') value.objects[0].bytes = -1;
    expect(() => validateManifest(value)).toThrow();
  });
  it('detects corrupt content and wrong lengths before restore writes', () => {
    const bytes = Buffer.from('fixture');
    const expected = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    expect(() => assertBytes(bytes, expected)).not.toThrow();
    expect(() => assertBytes(Buffer.from('corrupt'), expected)).toThrow();
    expect(() => assertBytes(Buffer.from('short'), expected)).toThrow();
  });
});

describe('Owned Docker cleanup', () => {
  beforeEach(() => spawnSync.mockReset());
  it('checks every ownership label before removal', () => {
    spawnSync.mockImplementation(() => ({
      status: 0,
      stdout: JSON.stringify([
        { Config: { Labels: { [label]: id } }, Labels: { [label]: id }, Driver: 'bridge', Internal: false }
      ])
    }));
    removeOwned(
      [
        ['network', own.network],
        ['volume', `${own.source}-data`],
        ['container', own.source]
      ],
      id
    );
    expect(spawnSync.mock.calls.filter(([, args]) => args.includes('rm'))).toHaveLength(3);
  });
  it('refuses to remove foreign resources', () => {
    spawnSync.mockReturnValue({
      status: 0,
      stdout: JSON.stringify([{ Config: { Labels: { [label]: 'foreign' } } }])
    });
    expect(() => removeOwned([['container', own.source]], id)).toThrow('cleanup incomplete');
    expect(spawnSync.mock.calls.some(([, args]) => args.includes('rm'))).toBe(false);
  });
});
