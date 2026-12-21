jest.mock('../../../config/env', () => ({
  fulfillmentEvidenceMaxFiles: 5
}));

jest.mock('../../../config/prisma', () => ({
  $queryRaw: jest.fn(),
  $transaction: jest.fn(),
  order: {
    findUnique: jest.fn()
  },
  rentalOrder: {
    findUnique: jest.fn()
  },
  fulfillmentEvidence: {
    count: jest.fn(),
    create: jest.fn(),
    delete: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn()
  },
  orderTimelineEvent: {
    create: jest.fn()
  }
}));

jest.mock('../../../utils/file-storage', () => ({
  createStoredFileDownload: jest.fn(),
  deleteStoredFile: jest.fn(),
  normalizeOriginalName: jest.fn((originalName) => {
    const clean = Array.from(String(originalName || 'upload'))
      .map((ch) => {
        const code = ch.charCodeAt(0);
        return code < 32 || code === 127 ? ' ' : ch;
      })
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    return (clean || 'upload').slice(0, 255);
  }),
  saveFulfillmentEvidence: jest.fn()
}));

jest.mock('../../notifications/notification.service', () => ({
  createForUser: jest.fn()
}));

const prisma = require('../../../config/prisma');
const { PAYMENT_TARGET_TYPES } = require('../../../constants/payments');
const fileStorage = require('../../../utils/file-storage');
const notificationService = require('../../notifications/notification.service');
const fulfillmentEvidenceService = require('../fulfillment-evidence.service');

const orderId = '11111111-1111-4111-8111-111111111111';
const evidenceId = '22222222-2222-4222-8222-222222222222';
const buyerId = '33333333-3333-4333-8333-333333333333';
const sellerId = '44444444-4444-4444-8444-444444444444';
const adminId = '55555555-5555-4555-8555-555555555555';

const buyerAuth = { userId: buyerId, roles: ['BUYER'] };
const sellerAuth = { userId: sellerId, roles: ['VENDOR'] };
const adminAuth = { userId: adminId, roles: ['ADMIN'] };

function target(overrides = {}) {
  return {
    id: orderId,
    buyerId,
    vendorId: sellerId,
    status: 'CONFIRMED',
    ...overrides
  };
}

function evidence(overrides = {}) {
  return {
    id: evidenceId,
    targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
    orderId,
    rentalOrderId: null,
    uploaderId: sellerId,
    storageUrl: 'storage://fulfillment-evidence/proof.pdf',
    originalName: 'bukti-serah-terima.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    note: 'Berita acara serah terima.',
    createdAt: new Date('2026-08-12T01:00:00.000Z'),
    uploader: {
      id: sellerId,
      name: 'Seller Satu',
      email: 'seller@example.test'
    },
    ...overrides
  };
}

describe('Fulfillment evidence service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(async (operation) => operation(prisma));
    prisma.$queryRaw.mockResolvedValue([]);
    fileStorage.saveFulfillmentEvidence.mockResolvedValue({
      storageUrl: 'storage://fulfillment-evidence/proof.pdf',
      originalName: 'bukti-serah-terima.pdf',
      mimetype: 'application/pdf',
      size: 2048
    });
    fileStorage.deleteStoredFile.mockResolvedValue(undefined);
    fileStorage.createStoredFileDownload.mockResolvedValue({
      mode: 'local',
      absolutePath: 'D:\\uploads\\fulfillment-evidence\\proof.pdf',
      downloadName: 'bukti-serah-terima.pdf',
      mimeType: 'application/pdf'
    });
    notificationService.createForUser.mockResolvedValue({});
  });

  it('uploads evidence for the selected seller and records it in the order timeline', async () => {
    prisma.order.findUnique.mockResolvedValue(target());
    prisma.fulfillmentEvidence.count.mockResolvedValue(0);
    prisma.fulfillmentEvidence.create.mockResolvedValue(evidence());
    prisma.orderTimelineEvent.create.mockResolvedValue({});

    const result = await fulfillmentEvidenceService.upload(
      PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      orderId,
      sellerAuth,
      { note: 'Berita acara serah terima.' },
      { originalname: 'bukti-serah-terima.pdf' }
    );

    expect(fileStorage.saveFulfillmentEvidence).toHaveBeenCalledTimes(1);
    expect(prisma.fulfillmentEvidence.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        orderId,
        rentalOrderId: null,
        uploaderId: sellerId,
        note: 'Berita acara serah terima.'
      }),
      include: expect.any(Object)
    });
    expect(prisma.orderTimelineEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        eventType: 'EVIDENCE_ADDED',
        orderId,
        actorId: sellerId,
        metadata: expect.objectContaining({ evidenceId })
      })
    });
    expect(notificationService.createForUser).toHaveBeenCalledWith(prisma, {
      userId: buyerId,
      type: 'FULFILLMENT_EVIDENCE_ADDED',
      title: 'Bukti layanan ditambahkan',
      message: 'bukti-serah-terima.pdf ditambahkan sebagai bukti pemenuhan pesanan.',
      referenceType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      referenceId: orderId
    });
    expect(result).toMatchObject({ id: evidenceId, originalName: 'bukti-serah-terima.pdf' });
  });

  it('rejects buyer uploads before writing a file', async () => {
    prisma.order.findUnique.mockResolvedValue(target());

    await expect(
      fulfillmentEvidenceService.upload(PAYMENT_TARGET_TYPES.AUCTION_ORDER, orderId, buyerAuth, {}, {})
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Only the selected seller or admin can upload fulfillment evidence'
    });

    expect(fileStorage.saveFulfillmentEvidence).not.toHaveBeenCalled();
  });

  it('rolls back the stored file when the evidence limit is reached', async () => {
    prisma.order.findUnique.mockResolvedValue(target());
    prisma.fulfillmentEvidence.count.mockResolvedValue(5);

    await expect(
      fulfillmentEvidenceService.upload(PAYMENT_TARGET_TYPES.AUCTION_ORDER, orderId, sellerAuth, {}, {})
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'An order can contain at most 5 fulfillment evidence files'
    });

    expect(fileStorage.deleteStoredFile).toHaveBeenCalledTimes(1);
    expect(fileStorage.deleteStoredFile).toHaveBeenCalledWith('storage://fulfillment-evidence/proof.pdf');
    expect(prisma.fulfillmentEvidence.create).not.toHaveBeenCalled();
  });

  it('lists evidence for the buyer party', async () => {
    prisma.rentalOrder.findUnique.mockResolvedValue(target());
    prisma.fulfillmentEvidence.findMany.mockResolvedValue([
      evidence({
        targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
        orderId: null,
        rentalOrderId: orderId
      })
    ]);

    const result = await fulfillmentEvidenceService.list(
      PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      orderId,
      buyerAuth
    );

    expect(result).toHaveLength(1);
    expect(prisma.fulfillmentEvidence.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { rentalOrderId: orderId } })
    );
  });

  it('returns an authenticated private document to an order party', async () => {
    prisma.order.findUnique.mockResolvedValue(target());
    prisma.fulfillmentEvidence.findFirst.mockResolvedValue(evidence());
    const result = await fulfillmentEvidenceService.getDocument(
      PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      orderId,
      evidenceId,
      buyerAuth
    );

    expect(result).toMatchObject({
      downloadName: 'bukti-serah-terima.pdf',
      mimeType: 'application/pdf'
    });
    expect(fileStorage.createStoredFileDownload).toHaveBeenCalledWith(
      'storage://fulfillment-evidence/proof.pdf',
      {
        disposition: 'attachment',
        downloadName: 'bukti-serah-terima.pdf',
        contentType: 'application/pdf'
      }
    );
  });

  it('lets an admin remove seller evidence before completion', async () => {
    prisma.order.findUnique.mockResolvedValue(target());
    prisma.fulfillmentEvidence.findFirst.mockResolvedValue(evidence());
    prisma.fulfillmentEvidence.delete.mockResolvedValue(evidence());
    prisma.orderTimelineEvent.create.mockResolvedValue({});

    const result = await fulfillmentEvidenceService.remove(
      PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      orderId,
      evidenceId,
      adminAuth
    );

    expect(result).toEqual({ id: evidenceId });
    expect(prisma.fulfillmentEvidence.delete).toHaveBeenCalledWith({ where: { id: evidenceId } });
    expect(fileStorage.deleteStoredFile).toHaveBeenCalledWith('storage://fulfillment-evidence/proof.pdf');
    expect(prisma.orderTimelineEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ eventType: 'EVIDENCE_REMOVED' })
    });
  });

  it('allows the assigned Seller to add evidence without reopening a completed order', async () => {
    prisma.order.findUnique.mockResolvedValue(target({ status: 'COMPLETED' }));
    prisma.fulfillmentEvidence.count.mockResolvedValue(0);
    await expect(
      fulfillmentEvidenceService.preflightUpload(PAYMENT_TARGET_TYPES.AUCTION_ORDER, orderId, sellerAuth)
    ).resolves.toBeUndefined();
    await expect(
      fulfillmentEvidenceService.preflightUpload(PAYMENT_TARGET_TYPES.AUCTION_ORDER, orderId, buyerAuth)
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it('does not let existing evidence be removed after the order is completed', async () => {
    prisma.order.findUnique.mockResolvedValue(target({ status: 'COMPLETED' }));
    prisma.fulfillmentEvidence.findFirst.mockResolvedValue(evidence());

    await expect(
      fulfillmentEvidenceService.remove(PAYMENT_TARGET_TYPES.AUCTION_ORDER, orderId, evidenceId, sellerAuth)
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Bukti layanan tidak dapat dihapus setelah pesanan selesai.'
    });

    expect(prisma.fulfillmentEvidence.delete).not.toHaveBeenCalled();
    expect(fileStorage.deleteStoredFile).not.toHaveBeenCalled();
  });

  it('redacts admin uploader email for Buyer/Seller and strips control characters on download', async () => {
    prisma.order.findUnique.mockResolvedValue(target());
    prisma.fulfillmentEvidence.findMany.mockResolvedValue([
      evidence({
        uploaderId: adminId,
        uploader: { id: adminId, name: 'Admin Ops', email: 'admin-secret@example.com' }
      })
    ]);

    const buyerView = await fulfillmentEvidenceService.list(
      PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      orderId,
      buyerAuth
    );
    const adminView = await fulfillmentEvidenceService.list(
      PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      orderId,
      adminAuth
    );

    expect(buyerView[0].uploader).toEqual({ id: adminId, name: 'Admin Ops', email: null });
    expect(adminView[0].uploader).toEqual({
      id: adminId,
      name: 'Admin Ops',
      email: 'admin-secret@example.com'
    });

    prisma.fulfillmentEvidence.findFirst.mockResolvedValue(
      evidence({ originalName: 'bukti\tpengiriman.pdf' })
    );
    fileStorage.createStoredFileDownload.mockResolvedValue({
      mode: 'local',
      downloadName: 'bukti pengiriman.pdf'
    });

    await fulfillmentEvidenceService.getDocument(
      PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      orderId,
      evidenceId,
      buyerAuth
    );
    expect(fileStorage.createStoredFileDownload).toHaveBeenCalledWith(
      'storage://fulfillment-evidence/proof.pdf',
      expect.objectContaining({ downloadName: 'bukti pengiriman.pdf' })
    );
  });
});
