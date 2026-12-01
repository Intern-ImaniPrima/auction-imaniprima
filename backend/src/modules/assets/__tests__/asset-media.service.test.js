jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  asset: {
    findUnique: jest.fn(),
    update: jest.fn()
  },
  assetMedia: {
    create: jest.fn(),
    delete: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  }
}));

jest.mock('../../../utils/file-storage', () => ({
  deleteStoredFile: jest.fn(),
  saveListingImage: jest.fn(),
  toPublicUploadPath: jest.fn((storageUrl) => storageUrl.replace('storage://', '/uploads/'))
}));

jest.mock('../../../utils/logger', () => ({
  serializeError: jest.fn((error) => ({ message: error.message })),
  warn: jest.fn()
}));

jest.mock('../../marketplace-config/marketplace-policy.service', () => ({
  assertSellerEligible: jest.fn()
}));

const prisma = require('../../../config/prisma');
const { ASSET_STATUSES } = require('../../../constants/assets');
const ROLES = require('../../../constants/roles');
const fileStorage = require('../../../utils/file-storage');
const logger = require('../../../utils/logger');
const marketplacePolicy = require('../../marketplace-config/marketplace-policy.service');
const assetMediaService = require('../asset-media.service');

const ownerId = '11111111-1111-4111-8111-111111111111';
const assetId = '22222222-2222-4222-8222-222222222222';
const mediaId = '33333333-3333-4333-8333-333333333333';
const secondMediaId = '66666666-6666-4666-8666-666666666666';

const auth = {
  userId: ownerId,
  roles: [ROLES.VENDOR]
};

const user = {
  id: ownerId,
  roles: [ROLES.VENDOR],
  verificationStatus: 'VERIFIED'
};

const upload = {
  originalname: 'meeting-room.png',
  mimetype: 'image/png',
  buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
  size: 9
};

function createMedia(overrides = {}) {
  return {
    id: mediaId,
    assetId,
    storageUrl: 'storage://listings/image.webp',
    thumbnailStorageUrl: 'storage://listings/image-thumb.webp',
    originalName: 'meeting-room.png',
    sourceMimeType: 'image/png',
    sourceSizeBytes: 120000,
    mimeType: 'image/webp',
    sizeBytes: 45000,
    width: 1280,
    height: 853,
    thumbnailSizeBytes: 8000,
    sortOrder: 0,
    createdAt: new Date('2026-08-03T01:00:00.000Z'),
    ...overrides
  };
}

function createAsset(overrides = {}) {
  return {
    id: assetId,
    ownerId,
    categoryId: null,
    name: 'Ruang Rapat Jakarta',
    description: 'Ruang rapat untuk kegiatan perusahaan.',
    assetType: 'OTHER',
    status: ASSET_STATUSES.ACTIVE,
    baseLocation: 'Jakarta Pusat',
    serviceArea: null,
    capacityValue: null,
    capacityUnit: null,
    metadata: null,
    submittedAt: new Date('2026-08-01T01:00:00.000Z'),
    reviewerId: '44444444-4444-4444-8444-444444444444',
    reviewedAt: new Date('2026-08-02T01:00:00.000Z'),
    reviewNote: null,
    createdAt: new Date('2026-07-20T01:00:00.000Z'),
    updatedAt: new Date('2026-08-02T01:00:00.000Z'),
    owner: null,
    reviewer: null,
    category: null,
    attributeValues: [],
    media: [],
    ...overrides
  };
}

describe('Asset media service', () => {
  it('does not place internal inventory photos on the public listing media endpoint', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset({ status: 'INVENTORY' }));
    await expect(assetMediaService.upload(assetId, auth, user, upload)).rejects.toMatchObject({
      statusCode: 409
    });
    expect(fileStorage.saveListingImage).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation((operation) => operation(prisma));
    marketplacePolicy.assertSellerEligible.mockResolvedValue({
      listingApprovalRequired: true
    });
    fileStorage.saveListingImage.mockResolvedValue({
      storageUrl: 'storage://listings/image.webp',
      thumbnailStorageUrl: 'storage://listings/image-thumb.webp',
      originalName: 'meeting-room.png',
      sourceMimetype: 'image/png',
      sourceSize: 120000,
      mimetype: 'image/webp',
      size: 45000,
      width: 1280,
      height: 853,
      thumbnailSize: 8000
    });
    fileStorage.deleteStoredFile.mockResolvedValue();
  });

  it('uploads media and returns an active listing to draft when approval is required', async () => {
    const activeAsset = createAsset();
    const updatedAsset = createAsset({
      status: ASSET_STATUSES.DRAFT,
      submittedAt: null,
      reviewerId: null,
      reviewedAt: null,
      media: [createMedia()]
    });
    prisma.asset.findUnique
      .mockResolvedValueOnce(activeAsset)
      .mockResolvedValueOnce(activeAsset)
      .mockResolvedValueOnce(updatedAsset);
    prisma.assetMedia.create.mockResolvedValue(createMedia());
    prisma.asset.update.mockResolvedValue(updatedAsset);

    const result = await assetMediaService.upload(assetId, auth, user, upload);

    expect(fileStorage.saveListingImage).toHaveBeenCalledWith(upload);
    expect(prisma.assetMedia.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        assetId,
        storageUrl: 'storage://listings/image.webp',
        thumbnailStorageUrl: 'storage://listings/image-thumb.webp',
        sourceMimeType: 'image/png',
        sourceSizeBytes: 120000,
        mimeType: 'image/webp',
        sizeBytes: 45000,
        width: 1280,
        height: 853,
        thumbnailSizeBytes: 8000,
        sortOrder: 0
      })
    });
    expect(prisma.asset.update).toHaveBeenCalledWith({
      where: { id: assetId },
      data: {
        status: ASSET_STATUSES.DRAFT,
        submittedAt: null,
        reviewerId: null,
        reviewedAt: null,
        reviewNote: null
      }
    });
    expect(result.status).toBe(ASSET_STATUSES.DRAFT);
    expect(result.media[0].url).toMatch(/^\/uploads\/listings\/image\.webp\?preview=\d{13}\.[a-f0-9]{64}$/);
    expect(result.media[0].thumbnailUrl).toMatch(
      /^\/uploads\/listings\/image-thumb\.webp\?preview=\d{13}\.[a-f0-9]{64}$/
    );
  });

  it('rejects uploads when the listing already has the configured media limit', async () => {
    prisma.asset.findUnique.mockResolvedValue(
      createAsset({
        media: Array.from({ length: 8 }, (_, index) =>
          createMedia({ id: `media-${index}`, sortOrder: index })
        )
      })
    );

    await expect(assetMediaService.upload(assetId, auth, user, upload)).rejects.toMatchObject({
      statusCode: 409,
      message: 'A listing can contain at most 8 images'
    });
    expect(fileStorage.saveListingImage).not.toHaveBeenCalled();
  });

  it('blocks media changes for a listing owned by another seller', async () => {
    prisma.asset.findUnique.mockResolvedValue(
      createAsset({ ownerId: '55555555-5555-4555-8555-555555555555' })
    );

    await expect(assetMediaService.upload(assetId, auth, user, upload)).rejects.toMatchObject({
      statusCode: 403,
      message: 'Only the listing owner can manage listing media'
    });
    expect(fileStorage.saveListingImage).not.toHaveBeenCalled();
  });

  it('removes the database record and stored image together', async () => {
    const activeAsset = createAsset({ media: [createMedia()] });
    const updatedAsset = createAsset({
      status: ASSET_STATUSES.DRAFT,
      submittedAt: null,
      reviewerId: null,
      reviewedAt: null,
      media: []
    });
    prisma.asset.findUnique.mockResolvedValueOnce(activeAsset).mockResolvedValueOnce(updatedAsset);
    prisma.assetMedia.delete.mockResolvedValue(createMedia());
    prisma.asset.update.mockResolvedValue(updatedAsset);

    const result = await assetMediaService.remove(assetId, mediaId, auth, user);

    expect(prisma.assetMedia.delete).toHaveBeenCalledWith({ where: { id: mediaId } });
    expect(fileStorage.deleteStoredFile).toHaveBeenNthCalledWith(1, 'storage://listings/image.webp');
    expect(fileStorage.deleteStoredFile).toHaveBeenNthCalledWith(2, 'storage://listings/image-thumb.webp');
    expect(result.media).toEqual([]);
  });

  it('removes a newly stored file when the database transaction fails', async () => {
    const activeAsset = createAsset();
    prisma.asset.findUnique.mockResolvedValueOnce(activeAsset).mockResolvedValueOnce(activeAsset);
    prisma.assetMedia.create.mockRejectedValue(new Error('database unavailable'));

    await expect(assetMediaService.upload(assetId, auth, user, upload)).rejects.toThrow(
      'database unavailable'
    );
    expect(fileStorage.deleteStoredFile).toHaveBeenNthCalledWith(1, 'storage://listings/image.webp');
    expect(fileStorage.deleteStoredFile).toHaveBeenNthCalledWith(2, 'storage://listings/image-thumb.webp');
  });

  it('reorders every image atomically and returns an active listing to draft', async () => {
    const firstMedia = createMedia();
    const secondMedia = createMedia({
      id: secondMediaId,
      storageUrl: 'storage://listings/second.png',
      thumbnailStorageUrl: 'storage://listings/second-thumb.webp',
      originalName: 'second.png',
      sortOrder: 1
    });
    const activeAsset = createAsset({ media: [firstMedia, secondMedia] });
    const updatedAsset = createAsset({
      status: ASSET_STATUSES.DRAFT,
      submittedAt: null,
      reviewerId: null,
      reviewedAt: null,
      media: [
        { ...secondMedia, sortOrder: 0 },
        { ...firstMedia, sortOrder: 1 }
      ]
    });
    prisma.asset.findUnique.mockResolvedValueOnce(activeAsset).mockResolvedValueOnce(updatedAsset);
    prisma.assetMedia.updateMany.mockResolvedValue({ count: 2 });
    prisma.assetMedia.update.mockResolvedValue({});
    prisma.asset.update.mockResolvedValue(updatedAsset);

    const result = await assetMediaService.reorder(assetId, [secondMediaId, mediaId], auth, user);

    expect(prisma.assetMedia.updateMany).toHaveBeenCalledWith({
      where: { assetId },
      data: { sortOrder: { increment: 1000 } }
    });
    expect(prisma.assetMedia.update).toHaveBeenNthCalledWith(1, {
      where: { id: secondMediaId },
      data: { sortOrder: 0 }
    });
    expect(prisma.assetMedia.update).toHaveBeenNthCalledWith(2, {
      where: { id: mediaId },
      data: { sortOrder: 1 }
    });
    expect(prisma.asset.update).toHaveBeenCalledWith({
      where: { id: assetId },
      data: {
        status: ASSET_STATUSES.DRAFT,
        submittedAt: null,
        reviewerId: null,
        reviewedAt: null,
        reviewNote: null
      }
    });
    expect(result.media.map((media) => media.id)).toEqual([secondMediaId, mediaId]);
  });

  it('does not rewrite media or reset approval when the submitted order is unchanged', async () => {
    const activeAsset = createAsset({ media: [createMedia()] });
    prisma.asset.findUnique.mockResolvedValueOnce(activeAsset).mockResolvedValueOnce(activeAsset);

    const result = await assetMediaService.reorder(assetId, [mediaId], auth, user);

    expect(prisma.assetMedia.updateMany).not.toHaveBeenCalled();
    expect(prisma.assetMedia.update).not.toHaveBeenCalled();
    expect(prisma.asset.update).not.toHaveBeenCalled();
    expect(result.status).toBe(ASSET_STATUSES.ACTIVE);
  });

  it('rejects an incomplete media order', async () => {
    prisma.asset.findUnique.mockResolvedValue(
      createAsset({
        media: [createMedia(), createMedia({ id: secondMediaId, sortOrder: 1 })]
      })
    );

    await expect(assetMediaService.reorder(assetId, [mediaId], auth, user)).rejects.toMatchObject({
      statusCode: 400,
      message: 'Media order must include every listing image exactly once'
    });
    expect(prisma.assetMedia.updateMany).not.toHaveBeenCalled();
  });

  it('preserves the database error when upload rollback file cleanup also fails', async () => {
    const activeAsset = createAsset();
    prisma.asset.findUnique.mockResolvedValueOnce(activeAsset).mockResolvedValueOnce(activeAsset);
    prisma.assetMedia.create.mockRejectedValue(new Error('database unavailable'));
    fileStorage.deleteStoredFile.mockRejectedValue(new Error('storage unavailable'));

    await expect(assetMediaService.upload(assetId, auth, user, upload)).rejects.toThrow(
      'database unavailable'
    );
    expect(logger.warn).toHaveBeenCalledWith(
      'listing_media_file_cleanup_failed',
      expect.objectContaining({ assetId, operation: 'UPLOAD_ROLLBACK' })
    );
  });

  it('locks the asset row FOR UPDATE and maps concurrent P2002 sortOrder collisions to 409', async () => {
    prisma.$queryRaw = jest.fn().mockResolvedValue([{ id: assetId }]);
    const activeAsset = createAsset();
    prisma.asset.findUnique.mockResolvedValue(activeAsset);
    fileStorage.saveListingImage.mockResolvedValue({
      storageUrl: 'storage://listings/race.webp',
      thumbnailStorageUrl: 'storage://listings/race-thumb.webp',
      originalName: 'race.png',
      sourceMimetype: 'image/png',
      sourceSize: 9,
      mimetype: 'image/webp',
      size: 9,
      width: 400,
      height: 400,
      thumbnailSize: 4
    });
    const p2002 = new Error('Unique constraint failed');
    p2002.code = 'P2002';
    prisma.assetMedia.create.mockRejectedValue(p2002);

    await expect(assetMediaService.upload(assetId, auth, user, upload)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('Media produk berubah bersamaan')
    });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(fileStorage.deleteStoredFile).toHaveBeenCalledTimes(2);
  });
});
