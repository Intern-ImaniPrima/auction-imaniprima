const { createListingMediaDelivery } = require('../listing-media-delivery.middleware');
const { createListingMediaPreviewToken } = require('../../utils/listing-media-preview-token');

function response() {
  return {
    setHeader: jest.fn(),
    redirect: jest.fn(),
    sendFile: jest.fn()
  };
}

function makeDb(mediaRecord) {
  return {
    assetMedia: {
      findFirst: jest.fn().mockResolvedValue(mediaRecord)
    },
    refreshToken: {
      findUnique: jest.fn().mockResolvedValue(null)
    }
  };
}

const PUBLIC_MEDIA = {
  id: 'media-1',
  assetId: 'asset-1',
  storageUrl: 'storage://listings/image.webp',
  asset: {
    id: 'asset-1',
    ownerId: 'seller-1',
    status: 'ACTIVE',
    category: { status: 'ACTIVE' },
    owner: { status: 'ACTIVE', verificationStatus: 'VERIFIED' }
  }
};

const DRAFT_MEDIA = {
  id: 'media-draft',
  assetId: 'asset-draft',
  storageUrl: 'storage://listings/draft.webp',
  asset: {
    id: 'asset-draft',
    ownerId: 'seller-1',
    status: 'DRAFT',
    category: { status: 'ACTIVE' },
    owner: { status: 'ACTIVE', verificationStatus: 'VERIFIED' }
  }
};

describe('Listing media delivery middleware', () => {
  it('redirects public listing media to a short-lived S3 URL', async () => {
    const storage = {
      toStorageUrl: jest.fn((key) => `storage://${key}`),
      createDownload: jest.fn().mockResolvedValue({
        mode: 'redirect',
        signedUrl: 'http://localhost:9000/bucket/listings/image.webp?signature=test'
      })
    };
    const middleware = createListingMediaDelivery({
      storage,
      db: makeDb(PUBLIC_MEDIA),
      marketplaceConfig: { ensureConfig: jest.fn().mockResolvedValue({ sellerKybRequired: true }) },
      config: { nodeEnv: 'test', s3PublicEndpoint: 'http://localhost:9000' }
    });
    const res = response();
    const next = jest.fn();

    await middleware({ params: ['image.webp'], headers: {}, query: {} }, res, next);

    expect(storage.createDownload).toHaveBeenCalledWith('storage://listings/image.webp', {
      disposition: 'inline'
    });
    expect(res.setHeader).toHaveBeenCalledWith('Cross-Origin-Resource-Policy', 'cross-origin');
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(res.redirect).toHaveBeenCalledWith(
      307,
      'http://localhost:9000/bucket/listings/image.webp?signature=test'
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('sends local public media and forwards send failures', async () => {
    const expectedError = new Error('file missing');
    const storage = {
      toStorageUrl: jest.fn((key) => `storage://${key}`),
      createDownload: jest.fn().mockResolvedValue({
        mode: 'local',
        absolutePath: 'D:\\uploads\\listings\\image.webp'
      })
    };
    const middleware = createListingMediaDelivery({
      storage,
      db: makeDb(PUBLIC_MEDIA),
      marketplaceConfig: { ensureConfig: jest.fn().mockResolvedValue({ sellerKybRequired: false }) }
    });
    const res = response();
    res.sendFile.mockImplementation((absolutePath, callback) => callback(expectedError));
    const next = jest.fn();

    await middleware({ params: ['image.webp'], headers: {}, query: {} }, res, next);

    expect(res.sendFile).toHaveBeenCalledWith('D:\\uploads\\listings\\image.webp', expect.any(Function));
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'public, max-age=86400, immutable');
    expect(next).toHaveBeenCalledWith(expectedError);
  });

  it('blocks anonymous and unrelated-user access to draft/orphan listing media without calling storage (SEC-08)', async () => {
    const storage = {
      toStorageUrl: jest.fn((key) => `storage://${key}`),
      createDownload: jest.fn()
    };

    const nextOrphan = jest.fn();
    await createListingMediaDelivery({
      storage,
      db: makeDb(null),
      marketplaceConfig: { ensureConfig: jest.fn().mockResolvedValue({ sellerKybRequired: false }) }
    })({ params: ['orphan.webp'], headers: {}, query: {} }, response(), nextOrphan);
    expect(nextOrphan).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
    expect(storage.createDownload).not.toHaveBeenCalled();

    const nextAnonDraft = jest.fn();
    await createListingMediaDelivery({
      storage,
      db: makeDb(DRAFT_MEDIA),
      marketplaceConfig: { ensureConfig: jest.fn().mockResolvedValue({ sellerKybRequired: false }) }
    })({ params: ['draft.webp'], headers: {}, query: {} }, response(), nextAnonDraft);
    expect(nextAnonDraft).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
    expect(storage.createDownload).not.toHaveBeenCalled();

    const nextOtherUser = jest.fn();
    await createListingMediaDelivery({
      storage,
      db: makeDb(DRAFT_MEDIA),
      marketplaceConfig: { ensureConfig: jest.fn().mockResolvedValue({ sellerKybRequired: false }) },
      authSession: {
        authenticateAccessToken: jest.fn().mockResolvedValue({
          user: { id: 'other-buyer', roles: ['BUYER'] }
        })
      }
    })(
      { params: ['draft.webp'], headers: { authorization: 'Bearer other-token' }, query: {} },
      response(),
      nextOtherUser
    );
    expect(nextOtherUser).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
    expect(storage.createDownload).not.toHaveBeenCalled();
  });

  it('allows owner/admin via Bearer token or signed preview token for draft listing media with private no-store cache (SEC-08)', async () => {
    const storage = {
      toStorageUrl: jest.fn((key) => `storage://${key}`),
      createDownload: jest.fn().mockResolvedValue({
        mode: 'local',
        absolutePath: 'D:\\uploads\\listings\\draft.webp'
      })
    };
    const secret = 'test-preview-signing-secret-at-least-32-chars';
    const validPreview = createListingMediaPreviewToken({
      assetId: 'asset-draft',
      storageUrl: 'storage://listings/draft.webp',
      secret
    });

    const middleware = createListingMediaDelivery({
      storage,
      db: makeDb(DRAFT_MEDIA),
      marketplaceConfig: { ensureConfig: jest.fn().mockResolvedValue({ sellerKybRequired: false }) },
      config: { jwtAccessSecret: secret }
    });

    const resPreview = response();
    resPreview.sendFile.mockImplementation((absolutePath, callback) => callback(null));
    const nextPreview = jest.fn();
    await middleware(
      { params: ['draft.webp'], headers: {}, query: { preview: validPreview } },
      resPreview,
      nextPreview
    );
    expect(resPreview.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(resPreview.sendFile).toHaveBeenCalled();
    expect(nextPreview).not.toHaveBeenCalled();

    const expiredPreview = createListingMediaPreviewToken({
      assetId: 'asset-draft',
      storageUrl: 'storage://listings/draft.webp',
      ttlMs: -1000,
      secret
    });
    const nextExpired = jest.fn();
    await middleware(
      { params: ['draft.webp'], headers: {}, query: { preview: expiredPreview } },
      response(),
      nextExpired
    );
    expect(nextExpired).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
  });

  it('maps invalid path TypeError to 400 and missing local file ENOENT to 404', async () => {
    const invalidStorage = {
      toStorageUrl: jest.fn(() => {
        throw new TypeError('Invalid path');
      })
    };
    const nextBad = jest.fn();
    await createListingMediaDelivery({ storage: invalidStorage, db: makeDb(PUBLIC_MEDIA) })(
      { params: ['../bad'], headers: {}, query: {} },
      response(),
      nextBad
    );
    expect(nextBad).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));

    const enoent = Object.assign(new Error('missing'), { code: 'ENOENT' });
    const missingStorage = {
      toStorageUrl: jest.fn((key) => `storage://${key}`),
      createDownload: jest.fn().mockRejectedValue(enoent)
    };
    const nextMissing = jest.fn();
    await createListingMediaDelivery({
      storage: missingStorage,
      db: makeDb(PUBLIC_MEDIA),
      marketplaceConfig: { ensureConfig: jest.fn().mockResolvedValue({ sellerKybRequired: false }) }
    })({ params: ['missing.webp'], headers: {}, query: {} }, response(), nextMissing);
    expect(nextMissing).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
  });

  it.each([
    ['http://localhost:4300', 'auction_refresh_session'],
    ['https://market.example.test', '__Host-auction_refresh']
  ])('uses the canonical cookie name and refresh validator for %s', async (frontendBaseUrl, name) => {
    const storage = {
      toStorageUrl: (key) => `storage://${key}`,
      createDownload: jest.fn().mockResolvedValue({ mode: 'local', absolutePath: 'draft.webp' })
    };
    const authSession = {
      authenticateRefreshToken: jest.fn().mockResolvedValue({ user: { id: 'seller-1', roles: ['VENDOR'] } })
    };
    const middleware = createListingMediaDelivery({
      storage,
      db: makeDb(DRAFT_MEDIA),
      authSession,
      config: { nodeEnv: 'test', frontendBaseUrl },
      marketplaceConfig: { ensureConfig: jest.fn().mockResolvedValue({}) }
    });
    const res = response();
    const next = jest.fn();
    await middleware(
      { params: ['draft.webp'], headers: { cookie: `${name}=synthetic-token` }, query: {} },
      res,
      next
    );
    expect(authSession.authenticateRefreshToken).toHaveBeenCalledWith('synthetic-token');
    expect(res.sendFile).toHaveBeenCalled();
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(next).not.toHaveBeenCalled();
  });

  it('fails closed when canonical refresh validation rejects MFA or session state', async () => {
    const storage = { toStorageUrl: (key) => `storage://${key}`, createDownload: jest.fn() };
    const authSession = { authenticateRefreshToken: jest.fn().mockRejectedValue(new Error('MFA required')) };
    const next = jest.fn();
    await createListingMediaDelivery({
      storage,
      db: makeDb(DRAFT_MEDIA),
      authSession,
      config: { nodeEnv: 'test', frontendBaseUrl: 'https://market.example.test' },
      marketplaceConfig: { ensureConfig: jest.fn().mockResolvedValue({}) }
    })(
      { params: ['draft.webp'], headers: { cookie: '__Host-auction_refresh=synthetic-token' }, query: {} },
      response(),
      next
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
    expect(storage.createDownload).not.toHaveBeenCalled();
  });
});
