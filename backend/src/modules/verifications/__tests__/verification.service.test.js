jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  user: {
    findUnique: jest.fn(),
    update: jest.fn()
  },
  verificationRequest: {
    count: jest.fn(),
    create: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn()
  }
}));

const prisma = require('../../../config/prisma');
const {
  VERIFICATION_DECISIONS,
  VERIFICATION_DOCUMENT_TYPES,
  VERIFICATION_REQUEST_STATUSES
} = require('../../../constants/verifications');
const verificationService = require('../verification.service');

const userId = '11111111-1111-4111-8111-111111111111';
const reviewerId = '22222222-2222-4222-8222-222222222222';
const verificationId = '33333333-3333-4333-8333-333333333333';

function createUser(overrides = {}) {
  return {
    id: userId,
    name: 'Vendor User',
    email: 'vendor@example.com',
    verificationStatus: 'UNVERIFIED',
    status: 'ACTIVE',
    ...overrides
  };
}

function createVerificationRequest(overrides = {}) {
  return {
    id: verificationId,
    userId,
    status: VERIFICATION_REQUEST_STATUSES.PENDING,
    documentType: VERIFICATION_DOCUMENT_TYPES.COMPANY_LEGAL_DOCUMENT,
    documentNumber: 'NIB-123',
    documentUrl: 'https://example.com/document.pdf',
    companyName: 'PT Example',
    submittedNote: 'Initial submission',
    reviewNote: null,
    reviewerId: null,
    reviewedAt: null,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    user: createUser({
      verificationStatus: 'PENDING'
    }),
    reviewer: null,
    ...overrides
  };
}

describe('Verification service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(async (operations) => Promise.all(operations));
  });

  it('submits verification request and marks user as pending', async () => {
    const verificationRequest = createVerificationRequest();

    prisma.user.findUnique.mockResolvedValue(createUser());
    prisma.verificationRequest.findFirst.mockResolvedValue(null);
    prisma.user.update.mockResolvedValue(createUser({ verificationStatus: 'PENDING' }));
    prisma.verificationRequest.create.mockResolvedValue(verificationRequest);

    const result = await verificationService.submit(userId, {
      documentType: VERIFICATION_DOCUMENT_TYPES.COMPANY_LEGAL_DOCUMENT,
      documentNumber: 'NIB-123',
      documentUrl: 'https://example.com/document.pdf',
      companyName: 'PT Example',
      submittedNote: 'Initial submission'
    });

    expect(prisma.verificationRequest.findFirst).toHaveBeenCalledWith({
      where: {
        userId,
        status: VERIFICATION_REQUEST_STATUSES.PENDING
      }
    });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: {
        id: userId
      },
      data: {
        verificationStatus: 'PENDING'
      }
    });
    expect(prisma.verificationRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId,
          documentType: VERIFICATION_DOCUMENT_TYPES.COMPANY_LEGAL_DOCUMENT,
          documentUrl: 'https://example.com/document.pdf'
        })
      })
    );
    expect(result.id).toBe(verificationId);
    expect(result.status).toBe(VERIFICATION_REQUEST_STATUSES.PENDING);
  });

  it('rejects submit when a pending request already exists', async () => {
    prisma.user.findUnique.mockResolvedValue(createUser());
    prisma.verificationRequest.findFirst.mockResolvedValue(createVerificationRequest());

    await expect(
      verificationService.submit(userId, {
        documentType: VERIFICATION_DOCUMENT_TYPES.PERSONAL_ID,
        documentUrl: 'https://example.com/id.pdf'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'A pending verification request already exists'
    });

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('lists verification requests with pagination metadata', async () => {
    prisma.verificationRequest.count.mockResolvedValue(12);
    prisma.verificationRequest.findMany.mockResolvedValue([createVerificationRequest()]);

    const result = await verificationService.list({
      status: VERIFICATION_REQUEST_STATUSES.PENDING,
      page: 2,
      limit: 5
    });

    expect(prisma.verificationRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: VERIFICATION_REQUEST_STATUSES.PENDING
        },
        skip: 5,
        take: 5
      })
    );
    expect(result.items).toHaveLength(1);
    expect(result.meta).toEqual({
      page: 2,
      limit: 5,
      total: 12,
      totalPages: 3
    });
  });

  it('approves a pending verification request and marks user as verified', async () => {
    const reviewedRequest = createVerificationRequest({
      status: VERIFICATION_REQUEST_STATUSES.APPROVED,
      reviewerId,
      reviewNote: 'Dokumen valid',
      reviewedAt: new Date('2026-07-01T01:00:00.000Z'),
      user: createUser({
        verificationStatus: 'VERIFIED'
      }),
      reviewer: {
        id: reviewerId,
        name: 'Admin User',
        email: 'admin@example.com'
      }
    });

    prisma.verificationRequest.findUnique.mockResolvedValue(createVerificationRequest());
    prisma.user.update.mockResolvedValue(createUser({ verificationStatus: 'VERIFIED' }));
    prisma.verificationRequest.update.mockResolvedValue(reviewedRequest);

    const result = await verificationService.review(verificationId, reviewerId, {
      decision: VERIFICATION_DECISIONS.APPROVE,
      reviewNote: 'Dokumen valid'
    });

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: {
        id: userId
      },
      data: {
        verificationStatus: 'VERIFIED'
      }
    });
    expect(prisma.verificationRequest.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: verificationId
        },
        data: expect.objectContaining({
          status: VERIFICATION_REQUEST_STATUSES.APPROVED,
          reviewNote: 'Dokumen valid',
          reviewerId,
          reviewedAt: expect.any(Date)
        })
      })
    );
    expect(result.status).toBe(VERIFICATION_REQUEST_STATUSES.APPROVED);
    expect(result.user.verificationStatus).toBe('VERIFIED');
  });

  it('rejects a request that has already been reviewed', async () => {
    prisma.verificationRequest.findUnique.mockResolvedValue(
      createVerificationRequest({
        status: VERIFICATION_REQUEST_STATUSES.APPROVED
      })
    );

    await expect(
      verificationService.review(verificationId, reviewerId, {
        decision: VERIFICATION_DECISIONS.REJECT,
        reviewNote: 'Dokumen tidak sesuai'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Verification request has already been reviewed'
    });

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
