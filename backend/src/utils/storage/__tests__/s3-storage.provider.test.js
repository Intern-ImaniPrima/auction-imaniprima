const {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand
} = require('@aws-sdk/client-s3');

const { createObjectStorage } = require('../object-storage');
const { createS3StorageProvider } = require('../s3-storage.provider');

function providerOptions(overrides = {}) {
  return {
    bucket: 'auction-files',
    region: 'us-east-1',
    endpoint: 'http://minio:9000',
    publicEndpoint: 'http://localhost:9000',
    forcePathStyle: true,
    accessKeyId: 'test-access-key',
    secretAccessKey: 'test-secret-key',
    ...overrides
  };
}

function dependencies() {
  return {
    client: { send: jest.fn() },
    signingClient: { send: jest.fn() },
    getSignedUrl: jest
      .fn()
      .mockResolvedValue(
        'http://localhost:9000/auction-files/verifications/document.pdf?X-Amz-Signature=test'
      )
  };
}

describe('S3-compatible object storage provider', () => {
  it('checks bucket access and writes objects with content metadata', async () => {
    const deps = dependencies();
    deps.client.send.mockResolvedValue({});
    const provider = createS3StorageProvider(providerOptions(), deps);
    const data = Buffer.from('document');

    await expect(provider.checkHealth()).resolves.toEqual({
      status: 'ok',
      bucket: 'auction-files',
      region: 'us-east-1'
    });
    await expect(
      provider.putObject('verifications/document.pdf', data, {
        contentType: 'application/pdf',
        cacheControl: 'private, no-store',
        metadata: {
          sha256: 'checksum',
          attempt: 1
        }
      })
    ).resolves.toEqual({
      key: 'verifications/document.pdf',
      sizeBytes: data.length
    });

    const healthCommand = deps.client.send.mock.calls[0][0];
    const putCommand = deps.client.send.mock.calls[1][0];
    expect(healthCommand).toBeInstanceOf(ListObjectsV2Command);
    expect(healthCommand.input).toEqual({ Bucket: 'auction-files', MaxKeys: 1 });
    expect(putCommand).toBeInstanceOf(PutObjectCommand);
    expect(putCommand.input).toMatchObject({
      Bucket: 'auction-files',
      Key: 'verifications/document.pdf',
      Body: data,
      ContentType: 'application/pdf',
      CacheControl: 'private, no-store',
      Metadata: {
        sha256: 'checksum',
        attempt: '1'
      }
    });
  });

  it('reads object bodies and returns normalized head metadata', async () => {
    const deps = dependencies();
    const modifiedAt = new Date('2026-08-12T03:00:00.000Z');
    deps.client.send
      .mockResolvedValueOnce({
        Body: {
          transformToByteArray: jest.fn().mockResolvedValue(Uint8Array.from([1, 2, 3]))
        }
      })
      .mockResolvedValueOnce({
        ContentLength: 3,
        LastModified: modifiedAt,
        ContentType: 'application/pdf',
        CacheControl: 'private, no-store',
        Metadata: { sha256: 'checksum' }
      })
      .mockRejectedValueOnce(
        Object.assign(new Error('missing'), {
          name: 'NotFound',
          $metadata: { httpStatusCode: 404 }
        })
      );
    const provider = createS3StorageProvider(providerOptions(), deps);

    await expect(provider.readObject('verifications/document.pdf')).resolves.toEqual(Buffer.from([1, 2, 3]));
    await expect(provider.statObject('verifications/document.pdf')).resolves.toEqual({
      key: 'verifications/document.pdf',
      sizeBytes: 3,
      modifiedAt,
      contentType: 'application/pdf',
      cacheControl: 'private, no-store',
      metadata: { sha256: 'checksum' }
    });
    await expect(provider.statObject('verifications/missing.pdf')).resolves.toBeNull();

    expect(deps.client.send.mock.calls[0][0]).toBeInstanceOf(GetObjectCommand);
    expect(deps.client.send.mock.calls[1][0]).toBeInstanceOf(HeadObjectCommand);
    expect(deps.client.send.mock.calls[2][0]).toBeInstanceOf(HeadObjectCommand);
  });

  it('paginates namespace inventory and normalizes metadata', async () => {
    const deps = dependencies();
    deps.client.send
      .mockResolvedValueOnce({
        IsTruncated: true,
        NextContinuationToken: 'next-page',
        Contents: [
          {
            Key: 'listings/second.webp',
            Size: 20,
            LastModified: new Date('2026-08-12T01:00:00.000Z')
          }
        ]
      })
      .mockResolvedValueOnce({
        IsTruncated: false,
        Contents: [
          {
            Key: 'listings/first.webp',
            Size: 10,
            LastModified: '2026-08-12T00:00:00.000Z'
          }
        ]
      });
    const provider = createS3StorageProvider(providerOptions(), deps);

    const objects = await provider.listObjects('listings');

    expect(objects.map((object) => object.key)).toEqual(['listings/first.webp', 'listings/second.webp']);
    expect(objects[0].modifiedAt).toEqual(new Date('2026-08-12T00:00:00.000Z'));
    expect(deps.client.send.mock.calls[0][0].input.Prefix).toBe('listings/');
    expect(deps.client.send.mock.calls[1][0].input.ContinuationToken).toBe('next-page');
  });

  it('deletes objects and creates short-lived signed downloads', async () => {
    const deps = dependencies();
    deps.client.send.mockResolvedValue({});
    const provider = createS3StorageProvider(providerOptions(), deps);

    await expect(provider.deleteObject('verifications/document.pdf')).resolves.toEqual({ deleted: true });
    const download = await provider.createDownload('verifications/document.pdf', {
      disposition: 'attachment',
      downloadName: 'dokumen legal.pdf',
      contentType: 'application/pdf',
      expiresInSeconds: 300
    });

    expect(deps.client.send.mock.calls[0][0]).toBeInstanceOf(DeleteObjectCommand);
    expect(download).toMatchObject({
      mode: 'redirect',
      key: 'verifications/document.pdf',
      expiresInSeconds: 300
    });
    const signedCommand = deps.getSignedUrl.mock.calls[0][1];
    expect(signedCommand).toBeInstanceOf(GetObjectCommand);
    expect(signedCommand.input).toMatchObject({
      Bucket: 'auction-files',
      Key: 'verifications/document.pdf',
      ResponseContentDisposition: "attachment; filename*=UTF-8''dokumen%20legal.pdf",
      ResponseContentType: 'application/pdf'
    });
    expect(deps.getSignedUrl.mock.calls[0][2]).toEqual({ expiresIn: 300 });
  });

  it('maps provider-neutral URLs through the S3 facade without exposing a local path', async () => {
    const deps = dependencies();
    deps.client.send.mockResolvedValue({});
    const storage = createObjectStorage(
      {
        storageProvider: 's3',
        storageSignedUrlExpiresInSeconds: 180,
        s3Bucket: 'auction-files',
        s3Region: 'us-east-1',
        s3Endpoint: 'http://minio:9000',
        s3PublicEndpoint: 'http://localhost:9000',
        s3ForcePathStyle: true,
        s3AccessKeyId: 'test-access-key',
        s3SecretAccessKey: 'test-secret-key'
      },
      { s3: deps }
    );

    const stored = await storage.putObject('fulfillment-evidence/proof.pdf', Buffer.from('proof'));
    const download = await storage.createDownload(stored.storageUrl, {
      downloadName: 'proof.pdf'
    });

    expect(stored.storageUrl).toBe('storage://fulfillment-evidence/proof.pdf');
    expect(download.mode).toBe('redirect');
    expect(deps.getSignedUrl.mock.calls[0][2]).toEqual({ expiresIn: 180 });
    expect(() => storage.resolveLocalObject(stored.storageUrl)).toThrow(
      'Configured storage provider does not expose a local file path'
    );
  });

  it('rejects incomplete credentials, invalid keys, and unsafe expiry values', async () => {
    expect(() =>
      createS3StorageProvider(
        providerOptions({
          secretAccessKey: null
        }),
        dependencies()
      )
    ).toThrow('S3 access key ID and secret access key must be configured together');

    const provider = createS3StorageProvider(providerOptions(), dependencies());
    await expect(provider.putObject('../outside.txt', Buffer.from('unsafe'))).rejects.toThrow(
      'Storage object key is invalid'
    );
    await expect(
      provider.createDownload('verifications/document.pdf', { expiresInSeconds: 30 })
    ).rejects.toThrow('S3 signed URL expiry must be an integer between 60 and 3600 seconds');
    await expect(
      provider.createDownload('verifications/document.pdf', {
        expiresInSeconds: 300,
        downloadName: 'unsafe\r\nname.pdf'
      })
    ).rejects.toThrow('S3 download name contains invalid control characters');
  });
});
