const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const { createLocalStorageProvider } = require('../local-storage.provider');
const { createObjectStorage } = require('../object-storage');

describe('Local object storage provider', () => {
  let uploadRoot;

  beforeEach(async () => {
    uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'auction-object-storage-'));
  });

  afterEach(async () => {
    await fs.rm(uploadRoot, { recursive: true, force: true });
  });

  it('writes objects atomically, lists metadata, and deletes idempotently', async () => {
    const provider = createLocalStorageProvider({ root: uploadRoot });
    const firstData = Buffer.from('first image');
    const secondData = Buffer.from('second image');

    await provider.putObject('listings/first.webp', firstData);
    await provider.putObject('listings/nested/second.webp', secondData);

    const firstObject = provider.resolveObject('listings/first.webp');
    const [storedData, providerData, objectStats, listedObjects, directoryEntries] = await Promise.all([
      fs.readFile(firstObject.absolutePath),
      provider.readObject('listings/first.webp'),
      provider.statObject('listings/first.webp'),
      provider.listObjects('listings'),
      fs.readdir(path.join(uploadRoot, 'listings'))
    ]);

    expect(storedData).toEqual(firstData);
    expect(providerData).toEqual(firstData);
    expect(objectStats).toEqual(
      expect.objectContaining({
        key: 'listings/first.webp',
        sizeBytes: firstData.length,
        metadata: {}
      })
    );
    expect(Number.isNaN(objectStats.modifiedAt.getTime())).toBe(false);
    expect(listedObjects.map((object) => object.key)).toEqual([
      'listings/first.webp',
      'listings/nested/second.webp'
    ]);
    expect(listedObjects[0]).toEqual(
      expect.objectContaining({
        sizeBytes: firstData.length
      })
    );
    expect(Number.isNaN(listedObjects[0].modifiedAt.getTime())).toBe(false);
    expect(directoryEntries.some((entry) => entry.endsWith('.tmp'))).toBe(false);

    await expect(provider.deleteObject('listings/first.webp')).resolves.toEqual({ deleted: true });
    await expect(provider.statObject('listings/first.webp')).resolves.toBeNull();
    await expect(provider.deleteObject('listings/first.webp')).resolves.toEqual({ deleted: false });
  });

  it('rejects absolute paths, traversal, empty segments, and unsupported data', async () => {
    const provider = createLocalStorageProvider({ root: uploadRoot });

    await expect(provider.putObject('../outside.txt', Buffer.from('unsafe'))).rejects.toThrow(
      'Storage object key is invalid'
    );
    await expect(provider.putObject('listings//image.webp', Buffer.from('unsafe'))).rejects.toThrow(
      'Storage object key is invalid'
    );
    await expect(provider.putObject('listings/image.webp', 'not-a-buffer')).rejects.toThrow(
      'Storage object data must be a Buffer or Uint8Array'
    );
    expect(() => provider.resolveObject('C:\\outside.txt')).toThrow('Storage object key is invalid');
  });

  it('maps provider-neutral storage URLs to the configured local provider', async () => {
    const storage = createObjectStorage({
      storageProvider: 'local',
      uploadRoot
    });

    const stored = await storage.putObject('listings/image.webp', Buffer.from('image'));
    const health = await storage.checkHealth();
    const listed = await storage.listObjects('listings');
    const data = await storage.readObject(stored.storageUrl);
    const stats = await storage.statObject(stored.storageUrl);
    const download = await storage.createDownload(stored.storageUrl);

    expect(stored.storageUrl).toBe('storage://listings/image.webp');
    expect(health).toEqual({ status: 'ok' });
    expect(listed).toEqual([
      expect.objectContaining({
        key: 'listings/image.webp',
        storageUrl: 'storage://listings/image.webp'
      })
    ]);
    expect(listed[0].modifiedAt instanceof Date).toBe(true);
    expect(data).toEqual(Buffer.from('image'));
    expect(stats).toEqual(
      expect.objectContaining({
        key: 'listings/image.webp',
        storageUrl: 'storage://listings/image.webp',
        sizeBytes: 5
      })
    );
    expect(download).toEqual({
      mode: 'local',
      key: 'listings/image.webp',
      absolutePath: path.join(uploadRoot, 'listings', 'image.webp')
    });
    expect(storage.resolveLocalObject(stored.storageUrl).absolutePath).toBe(
      path.join(uploadRoot, 'listings', 'image.webp')
    );
    expect(() => storage.resolveLocalObject('storage://../secret.txt')).toThrow(
      expect.objectContaining({ statusCode: 400 })
    );
    expect(() => storage.resolveLocalObject('https://example.test/image.webp')).toThrow(
      expect.objectContaining({ statusCode: 409 })
    );
  });

  it('fails fast when a storage provider is not implemented', () => {
    expect(() =>
      createObjectStorage({
        storageProvider: 'azure',
        uploadRoot
      })
    ).toThrow('Unsupported storage provider: azure');
  });
});
