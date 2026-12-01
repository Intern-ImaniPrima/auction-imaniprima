jest.mock('../../../config/prisma', () => ({
  $queryRaw: jest.fn(),
  $transaction: jest.fn(),
  user: {
    findUnique: jest.fn(),
    update: jest.fn()
  },
  notification: {
    create: jest.fn()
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

jest.mock('../../../utils/file-storage', () => ({
  createStoredFileDownload: jest.fn(),
  deleteStoredFile: jest.fn(),
  saveVerificationDocument: jest.fn()
}));

const prisma = require('../../../config/prisma');
const fileStorage = require('../../../utils/file-storage');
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
    documentUrl: 'storage://verifications/document.pdf',
    documentOriginalName: 'document.pdf',
    documentMimeType: 'application/pdf',
    documentSizeBytes: 12,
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
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation(async (operations) =>
      typeof operations === 'function' ? operations(prisma) : Promise.all(operations)
    );
    fileStorage.saveVerificationDocument.mockResolvedValue({
      filename: 'document.pdf',
      originalName: 'document.pdf',
      mimetype: 'application/pdf',
      size: 12,
      storageUrl: 'storage://verifications/document.pdf'
    });
    fileStorage.createStoredFileDownload.mockResolvedValue({
      mode: 'local',
      absolutePath: 'D:\\uploads\\verifications\\document.pdf',
      downloadName: `${VERIFICATION_DOCUMENT_TYPES.COMPANY_LEGAL_DOCUMENT.toLowerCase()}-${verificationId}.pdf`
    });
  });

  it.each(['test', 'development', 'production'])(
    'rejects URL verification in %s before reading or writing data',
    async (mode) => {
      const env = require('../../../config/env');
      const previous = env.nodeEnv;
      env.nodeEnv = mode;
      try {
        await expect(
          verificationService.submit(userId, {
            documentType: VERIFICATION_DOCUMENT_TYPES.PERSONAL_ID,
            documentUrl: 'storage://verifications/another-users-file.pdf'
          })
        ).rejects.toMatchObject({ statusCode: 410 });
        expect(prisma.user.findUnique).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
      } finally {
        env.nodeEnv = previous;
      }
    }
  );

  it('rejects submit when a pending request already exists', async () => {
    prisma.user.findUnique.mockResolvedValue(createUser());
    prisma.verificationRequest.findFirst.mockResolvedValue(createVerificationRequest());

    await expect(
      verificationService.submitWithUpload(
        userId,
        {
          documentType: VERIFICATION_DOCUMENT_TYPES.PERSONAL_ID
        },
        { buffer: Buffer.from('%PDF-1.4') }
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      errors: { code: 'VERIFICATION_PENDING' }
    });

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('submits verification request with uploaded document storage url', async () => {
    const verificationRequest = createVerificationRequest({
      documentUrl: 'storage://verifications/document.pdf',
      documentOriginalName: 'document.pdf',
      documentMimeType: 'application/pdf',
      documentSizeBytes: 12,
      submittedNote: null
    });
    const file = {
      originalname: 'document.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4'),
      size: 12
    };

    prisma.user.findUnique.mockResolvedValue(createUser());
    prisma.verificationRequest.findFirst.mockResolvedValue(null);
    prisma.user.update.mockResolvedValue(createUser({ verificationStatus: 'PENDING' }));
    prisma.verificationRequest.create.mockResolvedValue(verificationRequest);

    const result = await verificationService.submitWithUpload(
      userId,
      {
        documentType: VERIFICATION_DOCUMENT_TYPES.COMPANY_LEGAL_DOCUMENT,
        documentNumber: 'NIB-123',
        companyName: 'PT Example'
      },
      file
    );

    expect(fileStorage.saveVerificationDocument).toHaveBeenCalledWith(file);
    expect(prisma.verificationRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          documentUrl: 'storage://verifications/document.pdf',
          documentOriginalName: 'document.pdf',
          documentMimeType: 'application/pdf',
          documentSizeBytes: 12,
          submittedNote: null
        })
      })
    );
    expect(result.documentUrl).toBe('storage://verifications/document.pdf');
    expect(result.documentOriginalName).toBe('document.pdf');
    expect(result.documentMimeType).toBe('application/pdf');
    expect(result.documentSizeBytes).toBe(12);
  });

  it('deletes uploaded document when database submission fails', async () => {
    const file = {
      originalname: 'document.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4'),
      size: 12
    };

    prisma.user.findUnique.mockResolvedValue(createUser());
    prisma.verificationRequest.findFirst.mockResolvedValue(null);
    prisma.user.update.mockResolvedValue(createUser({ verificationStatus: 'PENDING' }));
    prisma.verificationRequest.create.mockRejectedValue(new Error('database failed'));

    await expect(
      verificationService.submitWithUpload(
        userId,
        {
          documentType: VERIFICATION_DOCUMENT_TYPES.COMPANY_LEGAL_DOCUMENT
        },
        file
      )
    ).rejects.toThrow('database failed');

    expect(fileStorage.deleteStoredFile).toHaveBeenCalledWith('storage://verifications/document.pdf');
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
    prisma.notification.create.mockResolvedValue({});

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
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId,
        type: 'VERIFICATION_APPROVED',
        referenceId: verificationId
      })
    });
  });

  it('rejects a pending verification request and notifies the user', async () => {
    const reviewedRequest = createVerificationRequest({
      status: VERIFICATION_REQUEST_STATUSES.REJECTED,
      reviewerId,
      reviewNote: 'Dokumen tidak sesuai',
      reviewedAt: new Date('2026-07-01T01:00:00.000Z'),
      user: createUser({
        verificationStatus: 'REJECTED'
      }),
      reviewer: {
        id: reviewerId,
        name: 'Admin User',
        email: 'admin@example.com'
      }
    });

    prisma.verificationRequest.findUnique.mockResolvedValue(createVerificationRequest());
    prisma.user.update.mockResolvedValue(createUser({ verificationStatus: 'REJECTED' }));
    prisma.verificationRequest.update.mockResolvedValue(reviewedRequest);
    prisma.notification.create.mockResolvedValue({});

    const result = await verificationService.review(verificationId, reviewerId, {
      decision: VERIFICATION_DECISIONS.REJECT,
      reviewNote: 'Dokumen tidak sesuai'
    });

    expect(result.status).toBe(VERIFICATION_REQUEST_STATUSES.REJECTED);
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId,
        type: 'VERIFICATION_REJECTED',
        referenceId: verificationId
      })
    });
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

  it('returns stored verification document for owner', async () => {
    prisma.verificationRequest.findUnique.mockResolvedValue(
      createVerificationRequest({
        documentUrl: 'storage://verifications/document.pdf'
      })
    );

    const result = await verificationService.getDocument(verificationId, {
      userId,
      roles: ['BUYER']
    });

    expect(fileStorage.createStoredFileDownload).toHaveBeenCalledWith(
      'storage://verifications/document.pdf',
      {
        disposition: 'attachment',
        downloadName: `${VERIFICATION_DOCUMENT_TYPES.COMPANY_LEGAL_DOCUMENT.toLowerCase()}-${verificationId}.pdf`
      }
    );
    expect(result.downloadName).toBe(
      `${VERIFICATION_DOCUMENT_TYPES.COMPANY_LEGAL_DOCUMENT.toLowerCase()}-${verificationId}.pdf`
    );
  });

  it('blocks verification document access for unrelated users', async () => {
    prisma.verificationRequest.findUnique.mockResolvedValue(
      createVerificationRequest({
        userId: '44444444-4444-4444-8444-444444444444'
      })
    );

    await expect(
      verificationService.getDocument(verificationId, {
        userId,
        roles: ['BUYER']
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Verification document access is not allowed'
    });
  });

  it.each([
    { documentOriginalName: null, documentMimeType: null, documentSizeBytes: null },
    { documentUrl: 'storage://fulfillment-evidence/foreign.pdf' },
    { documentUrl: 'storage://verifications/../foreign.pdf' },
    { documentUrl: 'https://example.com/foreign.pdf' },
    { documentSizeBytes: 0 }
  ])('does not download a legacy or invalid upload reference even for its request owner', async (fields) => {
    prisma.verificationRequest.findUnique.mockResolvedValue(createVerificationRequest(fields));
    await expect(
      verificationService.getDocument(verificationId, { userId, roles: ['BUYER'] })
    ).rejects.toMatchObject({ statusCode: 409, errors: { code: 'VERIFICATION_REUPLOAD_REQUIRED' } });
    expect(fileStorage.createStoredFileDownload).not.toHaveBeenCalled();
  });

  it('rejects approval of a legacy URL-only record without changing the account', async () => {
    prisma.verificationRequest.findUnique.mockResolvedValue(
      createVerificationRequest({ documentMimeType: null })
    );
    await expect(
      verificationService.review(verificationId, reviewerId, { decision: 'APPROVE' })
    ).rejects.toMatchObject({ statusCode: 409, errors: { code: 'VERIFICATION_REUPLOAD_REQUIRED' } });
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('redacts admin reviewer email in getMine while preserving it for admin review list', async () => {
    const testAdminId = '99999999-9999-4999-8999-999999999999';
    const reviewed = createVerificationRequest({
      status: VERIFICATION_REQUEST_STATUSES.APPROVED,
      reviewerId: testAdminId,
      reviewer: { id: testAdminId, name: 'Reviewer', email: 'admin-login@example.com' }
    });
    prisma.verificationRequest.findMany.mockResolvedValue([reviewed]);

    const mine = await verificationService.getMine(userId);
    expect(mine[0].reviewer).toEqual({ id: testAdminId, name: 'Reviewer', email: null });

    prisma.$transaction.mockResolvedValueOnce([1, [reviewed]]);
    const adminList = await verificationService.list({ page: 1, limit: 20 });
    expect(adminList.items[0].reviewer).toEqual({
      id: testAdminId,
      name: 'Reviewer',
      email: 'admin-login@example.com'
    });
  });
});
