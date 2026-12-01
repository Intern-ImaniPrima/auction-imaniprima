process.env.S3_PUBLIC_ENDPOINT = 'http://localhost:9000';

const mockAuthState = {
  userId: '11111111-1111-4111-8111-111111111111',
  roles: ['BUYER']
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
      roles: mockAuthState.roles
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

jest.mock('../verification.service', () => ({
  getDocument: jest.fn(),
  getMine: jest.fn(),
  list: jest.fn(),
  review: jest.fn(),
  submit: jest.fn(),
  submitWithUpload: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const {
  VERIFICATION_DECISIONS,
  VERIFICATION_DOCUMENT_TYPES,
  VERIFICATION_REQUEST_STATUSES
} = require('../../../constants/verifications');
const verificationService = require('../verification.service');

const verificationId = '22222222-2222-4222-8222-222222222222';

function createVerificationRequest(overrides = {}) {
  return {
    id: verificationId,
    userId: mockAuthState.userId,
    status: VERIFICATION_REQUEST_STATUSES.PENDING,
    documentType: VERIFICATION_DOCUMENT_TYPES.COMPANY_LEGAL_DOCUMENT,
    documentNumber: 'NIB-123',
    documentUrl: 'https://example.com/document.pdf',
    companyName: 'PT Example',
    submittedNote: 'Initial submission',
    reviewNote: null,
    reviewerId: null,
    reviewedAt: null,
    createdAt: '2026-07-01T00:00:00.000Z',
    updatedAt: '2026-07-01T00:00:00.000Z',
    user: null,
    reviewer: null,
    ...overrides
  };
}

describe('Verification routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.userId = '11111111-1111-4111-8111-111111111111';
    mockAuthState.roles = ['BUYER'];
  });

  it('returns the retired URL submission error from the service', async () => {
    const HttpError = require('../../../utils/http-error');
    verificationService.submit.mockRejectedValue(
      new HttpError(410, 'Pengajuan melalui tautan dokumen tidak tersedia. Unggah dokumen verifikasi Anda.')
    );

    const response = await request(app).post('/api/v1/verifications').send({
      documentType: VERIFICATION_DOCUMENT_TYPES.COMPANY_LEGAL_DOCUMENT,
      documentNumber: 'NIB-123',
      documentUrl: 'https://example.com/document.pdf',
      companyName: 'PT Example',
      submittedNote: 'Initial submission'
    });

    expect(response.status).toBe(410);
    expect(response.body.success).toBe(false);
    expect(verificationService.submit).toHaveBeenCalledWith(mockAuthState.userId, {
      documentType: VERIFICATION_DOCUMENT_TYPES.COMPANY_LEGAL_DOCUMENT,
      documentNumber: 'NIB-123',
      documentUrl: 'https://example.com/document.pdf',
      companyName: 'PT Example',
      submittedNote: 'Initial submission'
    });
  });

  it('submits a verification request with uploaded document file', async () => {
    verificationService.submitWithUpload.mockResolvedValue(
      createVerificationRequest({
        documentUrl: 'storage://verifications/document.pdf'
      })
    );

    const response = await request(app)
      .post('/api/v1/verifications/upload')
      .field('documentType', VERIFICATION_DOCUMENT_TYPES.COMPANY_LEGAL_DOCUMENT)
      .field('documentNumber', 'NIB-123')
      .field('companyName', 'PT Example')
      .field('submittedNote', 'Initial upload')
      .attach('document', Buffer.from('%PDF-1.4\n%test'), {
        filename: 'document.pdf',
        contentType: 'application/pdf'
      });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Verification request with document uploaded successfully');
    expect(verificationService.submitWithUpload).toHaveBeenCalledWith(
      mockAuthState.userId,
      {
        documentType: VERIFICATION_DOCUMENT_TYPES.COMPANY_LEGAL_DOCUMENT,
        documentNumber: 'NIB-123',
        companyName: 'PT Example',
        submittedNote: 'Initial upload'
      },
      expect.objectContaining({
        originalname: 'document.pdf',
        mimetype: 'application/pdf',
        buffer: expect.any(Buffer)
      })
    );
  });

  it('rejects unsupported verification upload file type', async () => {
    const response = await request(app)
      .post('/api/v1/verifications/upload')
      .field('documentType', VERIFICATION_DOCUMENT_TYPES.COMPANY_LEGAL_DOCUMENT)
      .attach('document', Buffer.from('plain text'), {
        filename: 'document.txt',
        contentType: 'text/plain'
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Gunakan dokumen PDF, JPG, atau PNG.');
    expect(verificationService.submitWithUpload).not.toHaveBeenCalled();
  });

  it('rejects verification upload when file is missing', async () => {
    const response = await request(app)
      .post('/api/v1/verifications/upload')
      .field('documentType', VERIFICATION_DOCUMENT_TYPES.COMPANY_LEGAL_DOCUMENT);

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Pilih dokumen verifikasi terlebih dahulu.');
    expect(verificationService.submitWithUpload).not.toHaveBeenCalled();
  });

  it('rejects invalid submit payloads', async () => {
    const response = await request(app).post('/api/v1/verifications').send({
      documentType: 'UNKNOWN',
      documentUrl: 'not-a-url'
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(verificationService.submit).not.toHaveBeenCalled();
  });

  it('returns own verification requests', async () => {
    verificationService.getMine.mockResolvedValue([createVerificationRequest()]);

    const response = await request(app).get('/api/v1/verifications/me');

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data).toHaveLength(1);
    expect(verificationService.getMine).toHaveBeenCalledWith(mockAuthState.userId);
  });

  it('downloads a verification document for authorized users', async () => {
    verificationService.getDocument.mockResolvedValue({
      mode: 'local',
      absolutePath: __filename,
      downloadName: 'document.pdf'
    });

    const response = await request(app).get(`/api/v1/verifications/${verificationId}/document`);

    expect(response.status).toBe(200);
    expect(response.headers['content-disposition']).toContain('document.pdf');
    expect(verificationService.getDocument).toHaveBeenCalledWith(verificationId, {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });

  it('redirects authorized verification downloads to a signed object URL', async () => {
    verificationService.getDocument.mockResolvedValue({
      mode: 'redirect',
      signedUrl: 'http://localhost:9000/auction-files/document.pdf?signature=test'
    });

    const response = await request(app).get(`/api/v1/verifications/${verificationId}/document`);

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe('http://localhost:9000/auction-files/document.pdf?signature=test');
    expect(response.headers['cache-control']).toBe('private, no-store');
  });

  it('blocks non-admin users from listing all verification requests', async () => {
    const response = await request(app).get('/api/v1/verifications');

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('Akun Anda tidak memiliki akses untuk tindakan ini.');
    expect(verificationService.list).not.toHaveBeenCalled();
  });

  it('allows admins to list verification requests with parsed query values', async () => {
    mockAuthState.roles = ['ADMIN'];
    verificationService.list.mockResolvedValue({
      items: [createVerificationRequest()],
      meta: {
        page: 2,
        limit: 5,
        total: 6,
        totalPages: 2
      }
    });

    const response = await request(app).get('/api/v1/verifications?status=PENDING&page=2&limit=5');

    expect(response.status).toBe(200);
    expect(response.body.data.meta.page).toBe(2);
    expect(verificationService.list).toHaveBeenCalledWith({
      status: VERIFICATION_REQUEST_STATUSES.PENDING,
      page: 2,
      limit: 5
    });
  });

  it('allows admins to approve verification requests', async () => {
    mockAuthState.roles = ['ADMIN'];
    verificationService.review.mockResolvedValue(
      createVerificationRequest({
        status: VERIFICATION_REQUEST_STATUSES.APPROVED,
        reviewerId: mockAuthState.userId
      })
    );

    const response = await request(app).patch(`/api/v1/verifications/${verificationId}/review`).send({
      decision: VERIFICATION_DECISIONS.APPROVE,
      reviewNote: 'Dokumen valid'
    });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Verification request reviewed successfully');
    expect(verificationService.review).toHaveBeenCalledWith(verificationId, mockAuthState.userId, {
      decision: VERIFICATION_DECISIONS.APPROVE,
      reviewNote: 'Dokumen valid'
    });
  });

  it('requires review note when admin rejects a verification request', async () => {
    mockAuthState.roles = ['ADMIN'];

    const response = await request(app).patch(`/api/v1/verifications/${verificationId}/review`).send({
      decision: VERIFICATION_DECISIONS.REJECT
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(verificationService.review).not.toHaveBeenCalled();
  });
});
