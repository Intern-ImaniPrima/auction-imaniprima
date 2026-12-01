const mockAuthState = {
  userId: '11111111-1111-4111-8111-111111111111',
  roles: ['VENDOR'],
  verificationStatus: 'VERIFIED'
};

jest.mock('../../../middlewares/auth.middleware', () => ({
  authenticateMfaEnrollment: jest.requireActual('../../../middlewares/auth.middleware')
    .authenticateMfaEnrollment,
  authenticate: (req, res, next) => {
    req.auth = {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    };
    req.user = {
      id: mockAuthState.userId,
      roles: mockAuthState.roles,
      verificationStatus: mockAuthState.verificationStatus
    };
    next();
  },
  authorizeRoles:
    (...allowedRoles) =>
    (req, res, next) => {
      const HttpError = require('../../../utils/http-error');
      const hasAllowedRole = req.auth.roles.some((role) => allowedRoles.includes(role));

      if (!hasAllowedRole) {
        return next(new HttpError(403, 'Insufficient role permission'));
      }

      return next();
    }
}));

jest.mock('../asset.service', () => ({
  archive: jest.fn(),
  create: jest.fn(),
  deactivate: jest.fn(),
  getById: jest.fn(),
  list: jest.fn(),
  listMine: jest.fn(),
  review: jest.fn(),
  submit: jest.fn(),
  update: jest.fn()
}));

jest.mock('../asset-media.service', () => ({
  preflightUpload: jest.fn().mockResolvedValue(),
  remove: jest.fn(),
  reorder: jest.fn(),
  upload: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const { ASSET_STATUSES, ASSET_TYPES } = require('../../../constants/assets');
const assetService = require('../asset.service');
const assetMediaService = require('../asset-media.service');

const assetId = '22222222-2222-4222-8222-222222222222';
const categoryId = '33333333-3333-4333-8333-333333333333';
const categoryAttributeId = '44444444-4444-4444-8444-444444444444';
const mediaId = '55555555-5555-4555-8555-555555555555';

function createAsset(overrides = {}) {
  return {
    id: assetId,
    ownerId: mockAuthState.userId,
    name: 'Document Courier Fleet',
    description: 'Fleet for secure document delivery',
    assetType: ASSET_TYPES.COURIER_SERVICE,
    status: ASSET_STATUSES.ACTIVE,
    baseLocation: 'Jakarta',
    serviceArea: 'Jabodetabek',
    capacityValue: 10,
    capacityUnit: 'package',
    metadata: null,
    createdAt: '2026-07-01T00:00:00.000Z',
    updatedAt: '2026-07-01T00:00:00.000Z',
    owner: null,
    ...overrides
  };
}

describe('Asset routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.userId = '11111111-1111-4111-8111-111111111111';
    mockAuthState.roles = ['VENDOR'];
    mockAuthState.verificationStatus = 'VERIFIED';
  });

  it('creates an asset for vendor users', async () => {
    assetService.create.mockResolvedValue(createAsset());

    const response = await request(app)
      .post('/api/v1/assets')
      .send({
        name: 'Document Courier Fleet',
        description: 'Fleet for secure document delivery',
        assetType: ASSET_TYPES.COURIER_SERVICE,
        baseLocation: 'Jakarta',
        serviceArea: 'Jabodetabek',
        capacityValue: 10,
        capacityUnit: 'package',
        terms: ['  Buyer memastikan akses lokasi tersedia.  ']
      });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Asset created successfully');
    expect(assetService.create).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      expect.objectContaining({
        verificationStatus: 'VERIFIED'
      }),
      expect.objectContaining({
        name: 'Document Courier Fleet',
        capacityValue: 10,
        terms: ['Buyer memastikan akses lokasi tersedia.']
      })
    );
  });

  it('rejects more than ten listing terms', async () => {
    const response = await request(app)
      .post('/api/v1/assets')
      .send({
        name: 'Document Courier Fleet',
        assetType: ASSET_TYPES.COURIER_SERVICE,
        baseLocation: 'Jakarta',
        terms: Array.from({ length: 11 }, (_, index) => `Ketentuan layanan ${index + 1}`)
      });

    expect(response.status).toBe(400);
    expect(assetService.create).not.toHaveBeenCalled();
  });

  it('rejects invalid asset payloads', async () => {
    const response = await request(app).post('/api/v1/assets').send({
      name: 'A',
      assetType: 'UNKNOWN',
      baseLocation: ''
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(assetService.create).not.toHaveBeenCalled();
  });

  it('lists assets with parsed query values', async () => {
    assetService.list.mockResolvedValue({
      items: [createAsset()],
      meta: {
        page: 2,
        limit: 5,
        total: 6,
        totalPages: 2
      }
    });

    const response = await request(app).get(
      `/api/v1/assets?assetType=${ASSET_TYPES.COURIER_SERVICE}&page=2&limit=5`
    );

    expect(response.status).toBe(200);
    expect(response.body.data.meta.page).toBe(2);
    expect(assetService.list).toHaveBeenCalledWith(
      {
        assetType: ASSET_TYPES.COURIER_SERVICE,
        page: 2,
        limit: 5
      },
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      }
    );
  });

  it('lists assets with parsed category attribute filters', async () => {
    assetService.list.mockResolvedValue({
      items: [createAsset({ categoryId })],
      meta: {
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1
      }
    });

    const attributeFilters = encodeURIComponent(
      JSON.stringify([
        {
          categoryAttributeId,
          min: 20,
          max: 30
        }
      ])
    );

    const response = await request(app).get(
      `/api/v1/assets?categoryId=${categoryId}&attributeFilters=${attributeFilters}`
    );

    expect(response.status).toBe(200);
    expect(assetService.list).toHaveBeenCalledWith(
      {
        categoryId,
        attributeFilters: [
          {
            categoryAttributeId,
            min: 20,
            max: 30
          }
        ],
        page: 1,
        limit: 20
      },
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      }
    );
  });

  it('blocks non-vendor users from listing own assets', async () => {
    mockAuthState.roles = ['BUYER'];

    const response = await request(app).get('/api/v1/assets/me');

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('Akun Anda tidak memiliki akses untuk tindakan ini.');
    expect(assetService.listMine).not.toHaveBeenCalled();
  });

  it('uploads a validated image to a vendor listing', async () => {
    assetMediaService.upload.mockResolvedValue(
      createAsset({
        media: [{ id: mediaId, url: '/uploads/listings/image.png' }]
      })
    );

    const response = await request(app)
      .post(`/api/v1/assets/${assetId}/media`)
      .attach('image', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]), {
        filename: 'listing.png',
        contentType: 'image/png'
      });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Listing image uploaded successfully');
    expect(assetMediaService.upload).toHaveBeenCalledWith(
      assetId,
      expect.objectContaining({ userId: mockAuthState.userId }),
      expect.objectContaining({ id: mockAuthState.userId }),
      expect.objectContaining({ originalname: 'listing.png', mimetype: 'image/png' })
    );
  });

  it('removes media from a vendor listing', async () => {
    assetMediaService.remove.mockResolvedValue(createAsset({ media: [] }));

    const response = await request(app).delete(`/api/v1/assets/${assetId}/media/${mediaId}`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Listing image removed successfully');
    expect(assetMediaService.remove).toHaveBeenCalledWith(
      assetId,
      mediaId,
      expect.objectContaining({ userId: mockAuthState.userId }),
      expect.objectContaining({ id: mockAuthState.userId })
    );
  });

  it('reorders media from a vendor listing', async () => {
    assetMediaService.reorder.mockResolvedValue(
      createAsset({
        media: [{ id: mediaId, sortOrder: 0, url: '/uploads/listings/image.png' }]
      })
    );

    const response = await request(app)
      .patch(`/api/v1/assets/${assetId}/media/order`)
      .send({ mediaIds: [mediaId] });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Listing images reordered successfully');
    expect(assetMediaService.reorder).toHaveBeenCalledWith(
      assetId,
      [mediaId],
      expect.objectContaining({ userId: mockAuthState.userId }),
      expect.objectContaining({ id: mockAuthState.userId })
    );
  });

  it('rejects duplicate IDs in a listing media order', async () => {
    const response = await request(app)
      .patch(`/api/v1/assets/${assetId}/media/order`)
      .send({ mediaIds: [mediaId, mediaId] });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(assetMediaService.reorder).not.toHaveBeenCalled();
  });

  it('archives an asset', async () => {
    assetService.archive.mockResolvedValue(
      createAsset({
        status: ASSET_STATUSES.ARCHIVED
      })
    );

    const response = await request(app).patch(`/api/v1/assets/${assetId}/archive`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Asset archived successfully');
    expect(assetService.archive).toHaveBeenCalledWith(assetId, {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });

  it('submits a vendor listing for approval', async () => {
    assetService.submit.mockResolvedValue(
      createAsset({
        status: ASSET_STATUSES.PENDING_APPROVAL
      })
    );

    const response = await request(app).patch(`/api/v1/assets/${assetId}/submit`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Asset submitted successfully');
    expect(response.body.data.status).toBe(ASSET_STATUSES.PENDING_APPROVAL);
    expect(assetService.submit).toHaveBeenCalledWith(
      assetId,
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      expect.objectContaining({
        id: mockAuthState.userId,
        roles: mockAuthState.roles
      })
    );
  });

  it('allows admins to review pending listings', async () => {
    mockAuthState.roles = ['ADMIN'];
    assetService.review.mockResolvedValue(
      createAsset({
        status: ASSET_STATUSES.ACTIVE
      })
    );

    const response = await request(app).patch(`/api/v1/assets/${assetId}/review`).send({
      decision: 'APPROVE',
      reviewNote: 'Listing is complete'
    });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Asset review completed successfully');
    expect(assetService.review).toHaveBeenCalledWith(
      assetId,
      {
        userId: mockAuthState.userId,
        roles: ['ADMIN']
      },
      {
        decision: 'APPROVE',
        reviewNote: 'Listing is complete'
      }
    );
  });

  it('requires a review note when rejecting a listing', async () => {
    mockAuthState.roles = ['ADMIN'];

    const response = await request(app).patch(`/api/v1/assets/${assetId}/review`).send({
      decision: 'REJECT'
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(assetService.review).not.toHaveBeenCalled();
  });

  it('prevents status activation through the generic update endpoint', async () => {
    const response = await request(app).patch(`/api/v1/assets/${assetId}`).send({
      status: ASSET_STATUSES.ACTIVE
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(assetService.update).not.toHaveBeenCalled();
  });

  it('deactivates an active listing for vendor users', async () => {
    assetService.deactivate.mockResolvedValue(
      createAsset({
        status: ASSET_STATUSES.INACTIVE
      })
    );

    const response = await request(app).patch(`/api/v1/assets/${assetId}/deactivate`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Asset deactivated successfully');
    expect(assetService.deactivate).toHaveBeenCalledWith(assetId, {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });
});
