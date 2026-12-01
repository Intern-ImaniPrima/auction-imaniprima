process.env.S3_PUBLIC_ENDPOINT = 'http://localhost:9000';

const mockAuthState = {
  userId: '11111111-1111-4111-8111-111111111111',
  roles: ['VENDOR']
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
      verificationStatus: 'VERIFIED'
    };
    next();
  },
  authorizeRoles:
    (...allowedRoles) =>
    (req, res, next) => {
      const HttpError = require('../../../utils/http-error');
      const allowed = req.auth.roles.some((role) => allowedRoles.includes(role));
      return allowed ? next() : next(new HttpError(403, 'Insufficient role permission'));
    }
}));

jest.mock('../fulfillment-evidence.service', () => ({
  getDocument: jest.fn(),
  list: jest.fn(),
  preflightUpload: jest.fn().mockResolvedValue(),
  remove: jest.fn(),
  upload: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const { PAYMENT_TARGET_TYPES } = require('../../../constants/payments');
const fulfillmentEvidenceService = require('../fulfillment-evidence.service');

const targetId = '22222222-2222-4222-8222-222222222222';
const evidenceId = '33333333-3333-4333-8333-333333333333';

function evidence(overrides = {}) {
  return {
    id: evidenceId,
    targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
    orderId: targetId,
    rentalOrderId: null,
    uploaderId: mockAuthState.userId,
    originalName: 'bukti.png',
    mimeType: 'image/png',
    sizeBytes: 8,
    note: 'Bukti serah terima.',
    createdAt: '2026-08-12T01:00:00.000Z',
    uploader: null,
    ...overrides
  };
}

describe('Fulfillment evidence routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.roles = ['VENDOR'];
  });

  it('uploads multipart evidence to an auction order', async () => {
    fulfillmentEvidenceService.upload.mockResolvedValue(evidence());

    const response = await request(app)
      .post(`/api/v1/orders/${targetId}/evidence`)
      .field('note', 'Bukti serah terima.')
      .attach('evidence', Buffer.from([0x89, 0x50, 0x4e, 0x47]), {
        filename: 'bukti.png',
        contentType: 'image/png'
      });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Fulfillment evidence uploaded successfully');
    expect(fulfillmentEvidenceService.upload).toHaveBeenCalledWith(
      PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      targetId,
      expect.objectContaining({ userId: mockAuthState.userId }),
      { note: 'Bukti serah terima.' },
      expect.objectContaining({ originalname: 'bukti.png', mimetype: 'image/png' })
    );
  });

  it('lists rental evidence for an authenticated order party', async () => {
    fulfillmentEvidenceService.list.mockResolvedValue([
      evidence({ targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER })
    ]);

    const response = await request(app).get(`/api/v1/rentals/${targetId}/evidence`);

    expect(response.status).toBe(200);
    expect(fulfillmentEvidenceService.list).toHaveBeenCalledWith(
      PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      targetId,
      expect.objectContaining({ userId: mockAuthState.userId })
    );
  });

  it('redirects an authorized evidence download to object storage', async () => {
    fulfillmentEvidenceService.getDocument.mockResolvedValue({
      mode: 'redirect',
      signedUrl: 'http://localhost:9000/auction-files/proof.pdf?signature=test'
    });

    const response = await request(app).get(`/api/v1/orders/${targetId}/evidence/${evidenceId}/download`);

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe('http://localhost:9000/auction-files/proof.pdf?signature=test');
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(fulfillmentEvidenceService.getDocument).toHaveBeenCalledWith(
      PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      targetId,
      evidenceId,
      expect.objectContaining({ userId: mockAuthState.userId })
    );
  });

  it('removes rental evidence through the selected seller endpoint', async () => {
    fulfillmentEvidenceService.remove.mockResolvedValue({ id: evidenceId });

    const response = await request(app).delete(`/api/v1/rentals/${targetId}/evidence/${evidenceId}`);

    expect(response.status).toBe(200);
    expect(fulfillmentEvidenceService.remove).toHaveBeenCalledWith(
      PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      targetId,
      evidenceId,
      expect.objectContaining({ userId: mockAuthState.userId })
    );
  });

  it('rejects buyer uploads at the route boundary', async () => {
    mockAuthState.roles = ['BUYER'];

    const response = await request(app)
      .post(`/api/v1/orders/${targetId}/evidence`)
      .attach('evidence', Buffer.from([0x89, 0x50, 0x4e, 0x47]), {
        filename: 'bukti.png',
        contentType: 'image/png'
      });

    expect(response.status).toBe(403);
    expect(fulfillmentEvidenceService.upload).not.toHaveBeenCalled();
  });

  it('rejects a missing or unsupported evidence file', async () => {
    const [missing, unsupported] = await Promise.all([
      request(app).post(`/api/v1/orders/${targetId}/evidence`).field('note', 'Bukti serah terima.'),
      request(app).post(`/api/v1/orders/${targetId}/evidence`).attach('evidence', Buffer.from('plain text'), {
        filename: 'bukti.txt',
        contentType: 'text/plain'
      })
    ]);

    expect(missing.status).toBe(400);
    expect(missing.body.message).toBe('Pilih file bukti pelaksanaan terlebih dahulu.');
    expect(unsupported.status).toBe(400);
    expect(unsupported.body.message).toBe('Gunakan bukti PDF, JPG, PNG, atau WebP.');
  });
});
