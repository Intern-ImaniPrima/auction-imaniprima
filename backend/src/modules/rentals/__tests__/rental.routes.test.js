const mockAuthState = {
  userId: '11111111-1111-4111-8111-111111111111',
  roles: ['BUYER'],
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

jest.mock('../rental.service', () => ({
  acknowledge: jest.fn(),
  cancel: jest.fn(),
  complete: jest.fn(),
  create: jest.fn(),
  getById: jest.fn(),
  listAvailableSlots: jest.fn(),
  list: jest.fn(),
  listTimeline: jest.fn(),
  listMine: jest.fn()
}));

jest.mock('../rental-catalog.service', () => ({
  list: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const { RENTAL_ORDER_STATUSES } = require('../../../constants/rentals');
const rentalCatalogService = require('../rental-catalog.service');
const rentalService = require('../rental.service');

const rentalId = '22222222-2222-4222-8222-222222222222';
const availabilityId = '33333333-3333-4333-8333-333333333333';

function createRental(overrides = {}) {
  return {
    id: rentalId,
    buyerId: mockAuthState.userId,
    vendorId: '44444444-4444-4444-8444-444444444444',
    assetId: '55555555-5555-4555-8555-555555555555',
    availabilityId,
    priceAmount: 100000,
    currency: 'IDR',
    status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
    notes: null,
    paymentExpiresAt: '2026-07-01T00:30:00.000Z',
    confirmedAt: null,
    cancelledAt: null,
    completedAt: null,
    createdAt: '2026-07-01T00:00:00.000Z',
    updatedAt: '2026-07-01T00:00:00.000Z',
    buyer: null,
    vendor: null,
    asset: null,
    availability: null,
    ...overrides
  };
}

function createTimelineEvent(overrides = {}) {
  return {
    id: '99999999-9999-4999-8999-999999999999',
    targetType: 'RENTAL_ORDER',
    orderId: null,
    rentalOrderId: rentalId,
    actorId: mockAuthState.userId,
    eventType: 'CREATED',
    fromStatus: null,
    toStatus: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
    title: 'Rental order dibuat',
    message: 'Rental order dibuat dan menunggu pembayaran.',
    metadata: null,
    occurredAt: '2026-07-01T00:00:00.000Z',
    createdAt: '2026-07-01T00:00:00.000Z',
    actor: null,
    ...overrides
  };
}

describe('Rental routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.userId = '11111111-1111-4111-8111-111111111111';
    mockAuthState.roles = ['BUYER'];
    mockAuthState.verificationStatus = 'VERIFIED';
  });

  it('lets a seller acknowledge readiness with a trimmed optional note', async () => {
    mockAuthState.roles = ['VENDOR'];
    rentalService.acknowledge.mockResolvedValue(createRental({ status: 'CONFIRMED' }));
    await request(app)
      .patch(`/api/v1/rentals/${rentalId}/acknowledge`)
      .send({ note: '  Operator siap  ' })
      .expect(200);
    expect(rentalService.acknowledge).toHaveBeenCalledWith(rentalId, expect.any(Object), {
      note: 'Operator siap'
    });
  });

  it.each(['BUYER', 'ADMIN'])('rejects readiness impersonation by %s', async (role) => {
    mockAuthState.roles = [role];
    await request(app).patch(`/api/v1/rentals/${rentalId}/acknowledge`).send({}).expect(403);
    expect(rentalService.acknowledge).not.toHaveBeenCalled();
  });

  it('rejects an oversized readiness note', async () => {
    mockAuthState.roles = ['VENDOR'];
    await request(app)
      .patch(`/api/v1/rentals/${rentalId}/acknowledge`)
      .send({ note: 'x'.repeat(501) })
      .expect(400);
    expect(rentalService.acknowledge).not.toHaveBeenCalled();
  });

  it('creates rental for buyer users', async () => {
    rentalService.create.mockResolvedValue(createRental());

    const response = await request(app).post('/api/v1/rentals').send({
      availabilityId,
      notes: 'Need secure pickup'
    });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Rental created successfully');
    expect(rentalService.create).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      expect.objectContaining({
        roles: ['BUYER']
      }),
      {
        availabilityId,
        notes: 'Need secure pickup'
      }
    );
  });

  it('blocks non-buyer users from creating rental', async () => {
    mockAuthState.roles = ['VENDOR'];

    const response = await request(app).post('/api/v1/rentals').send({
      availabilityId
    });

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('Akun Anda tidak memiliki akses untuk tindakan ini.');
    expect(rentalService.create).not.toHaveBeenCalled();
  });

  it('parses an optional booking subrange for rental creation', async () => {
    rentalService.create.mockResolvedValue(createRental());

    const response = await request(app).post('/api/v1/rentals').send({
      availabilityId,
      startAt: '2030-01-01T10:00:00.000Z',
      endAt: '2030-01-01T12:00:00.000Z'
    });

    expect(response.status).toBe(201);
    expect(rentalService.create).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Object),
      expect.objectContaining({
        availabilityId,
        startAt: new Date('2030-01-01T10:00:00.000Z'),
        endAt: new Date('2030-01-01T12:00:00.000Z')
      })
    );
  });

  it('requires booking start and end to be sent together', async () => {
    const response = await request(app).post('/api/v1/rentals').send({
      availabilityId,
      startAt: '2030-01-01T10:00:00.000Z'
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(rentalService.create).not.toHaveBeenCalled();
  });

  it('rejects invalid availability id', async () => {
    const response = await request(app).post('/api/v1/rentals').send({
      availabilityId: 'not-a-uuid'
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(rentalService.create).not.toHaveBeenCalled();
  });

  it('lists rentals related to the current user with parsed query values', async () => {
    rentalService.listMine.mockResolvedValue({
      items: [createRental()],
      meta: {
        page: 2,
        limit: 5,
        total: 6,
        totalPages: 2
      }
    });

    const response = await request(app).get(
      `/api/v1/rentals/me?status=${RENTAL_ORDER_STATUSES.PENDING_PAYMENT}&page=2&limit=5`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('My rentals retrieved successfully');
    expect(rentalService.listMine).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
        page: 2,
        limit: 5
      }
    );
  });

  it('lists available rental slots with parsed filters', async () => {
    rentalService.listAvailableSlots.mockResolvedValue({
      items: [
        {
          id: availabilityId,
          assetId: '55555555-5555-4555-8555-555555555555',
          status: 'AVAILABLE',
          startAt: '2026-07-02T01:00:00.000Z',
          endAt: '2026-07-02T03:00:00.000Z',
          priceAmount: 100000,
          currency: 'IDR',
          asset: null
        }
      ],
      meta: {
        page: 1,
        limit: 10,
        total: 1,
        totalPages: 1
      }
    });

    const response = await request(app).get(
      '/api/v1/rentals/available-slots?assetType=COURIER_SERVICE&location=Jakarta&minPrice=50000&maxPrice=250000&page=1&limit=10'
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Available rental slots retrieved successfully');
    expect(rentalService.listAvailableSlots).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        assetType: 'COURIER_SERVICE',
        location: 'Jakarta',
        minPrice: 50000,
        maxPrice: 250000,
        page: 1,
        limit: 10
      }
    );
  });

  it('lists the buyer rental catalog with parsed pagination, search, and sorting', async () => {
    rentalCatalogService.list.mockResolvedValue({
      items: [],
      meta: { page: 2, limit: 6, total: 12, totalPages: 2 },
      facets: {
        availableSlotCount: 21,
        verifiedListingCount: 12,
        locationCount: 12,
        categoryCounts: {}
      }
    });

    const response = await request(app).get(
      `/api/v1/rentals/catalog?q=meeting&categoryId=22222222-2222-4222-8222-222222222222&maxPrice=2000000&sort=PRICE_ASC&page=2&limit=6`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Rental catalog retrieved successfully');
    expect(rentalCatalogService.list).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        q: 'meeting',
        categoryId: '22222222-2222-4222-8222-222222222222',
        maxPrice: 2000000,
        sort: 'PRICE_ASC',
        page: 2,
        limit: 6
      }
    );
  });

  it('rejects invalid available slot price range', async () => {
    const response = await request(app).get('/api/v1/rentals/available-slots?minPrice=250000&maxPrice=50000');

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(rentalService.listAvailableSlots).not.toHaveBeenCalled();
  });

  it('lists all rentals for admin users with parsed filters', async () => {
    mockAuthState.roles = ['ADMIN'];
    rentalService.list.mockResolvedValue({
      items: [createRental()],
      meta: {
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1
      }
    });

    const response = await request(app).get(
      `/api/v1/rentals?status=${RENTAL_ORDER_STATUSES.PENDING_PAYMENT}&search=Ruang%20Rapat&page=2&limit=5`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Rentals retrieved successfully');
    expect(rentalService.list).toHaveBeenCalledWith({
      status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
      search: 'Ruang Rapat',
      page: 2,
      limit: 5
    });
  });

  it('rejects an admin rental search shorter than two characters', async () => {
    mockAuthState.roles = ['ADMIN'];

    const response = await request(app).get('/api/v1/rentals?search=x');

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(rentalService.list).not.toHaveBeenCalled();
  });

  it('retrieves rental detail', async () => {
    rentalService.getById.mockResolvedValue(createRental());

    const response = await request(app).get(`/api/v1/rentals/${rentalId}`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Rental retrieved successfully');
    expect(rentalService.getById).toHaveBeenCalledWith(rentalId, {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });

  it('retrieves rental timeline', async () => {
    rentalService.listTimeline.mockResolvedValue([createTimelineEvent()]);

    const response = await request(app).get(`/api/v1/rentals/${rentalId}/timeline`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Rental timeline retrieved successfully');
    expect(response.body.data).toHaveLength(1);
    expect(rentalService.listTimeline).toHaveBeenCalledWith(rentalId, {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });

  it('cancels a rental', async () => {
    rentalService.cancel.mockResolvedValue(
      createRental({
        status: RENTAL_ORDER_STATUSES.CANCELLED,
        cancelledAt: '2026-07-01T01:00:00.000Z'
      })
    );

    const response = await request(app).patch(`/api/v1/rentals/${rentalId}/cancel`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Rental cancelled successfully');
    expect(rentalService.cancel).toHaveBeenCalledWith(
      rentalId,
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {}
    );
  });

  it('passes a validated cancellation reason to the rental service', async () => {
    mockAuthState.roles = ['ADMIN'];
    rentalService.cancel.mockResolvedValue(
      createRental({
        status: RENTAL_ORDER_STATUSES.CANCELLED,
        cancelledAt: '2026-07-01T01:00:00.000Z'
      })
    );

    const response = await request(app).patch(`/api/v1/rentals/${rentalId}/cancel`).send({
      reason: 'Jadwal penyedia perlu diverifikasi ulang.'
    });

    expect(response.status).toBe(200);
    expect(rentalService.cancel).toHaveBeenCalledWith(
      rentalId,
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        reason: 'Jadwal penyedia perlu diverifikasi ulang.'
      }
    );
  });

  it('rejects a cancellation reason shorter than ten characters', async () => {
    const response = await request(app).patch(`/api/v1/rentals/${rentalId}/cancel`).send({
      reason: 'singkat'
    });

    expect(response.status).toBe(400);
    expect(rentalService.cancel).not.toHaveBeenCalled();
  });

  it('does not expose a manual rental confirmation endpoint', async () => {
    mockAuthState.roles = ['VENDOR'];

    const response = await request(app).patch(`/api/v1/rentals/${rentalId}/confirm`);

    expect(response.status).toBe(404);
    expect(response.body.message).toContain('tidak ditemukan');
  });

  it('completes a rental for vendor users', async () => {
    mockAuthState.roles = ['VENDOR'];
    rentalService.complete.mockResolvedValue(
      createRental({
        status: RENTAL_ORDER_STATUSES.COMPLETED,
        completedAt: '2026-07-01T02:00:00.000Z'
      })
    );

    const response = await request(app).patch(`/api/v1/rentals/${rentalId}/complete`).send({
      completionNote: 'Ruangan telah digunakan dan dikembalikan dengan baik.'
    });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Rental completed successfully');
    expect(rentalService.complete).toHaveBeenCalledWith(
      rentalId,
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        completionNote: 'Ruangan telah digunakan dan dikembalikan dengan baik.'
      }
    );
  });

  it('rejects an invalid rental completion note', async () => {
    mockAuthState.roles = ['VENDOR'];

    const response = await request(app).patch(`/api/v1/rentals/${rentalId}/complete`).send({
      completionNote: 'selesai'
    });

    expect(response.status).toBe(400);
    expect(rentalService.complete).not.toHaveBeenCalled();
  });
});
