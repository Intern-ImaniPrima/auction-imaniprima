const crypto = require('crypto');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const uploadRoot = path.join(os.tmpdir(), `auction-fulfillment-evidence-${crypto.randomUUID()}`);
process.env.UPLOAD_ROOT = uploadRoot;

const prisma = require('../src/config/prisma');
const ROLES = require('../src/constants/roles');
const { PAYMENT_TARGET_TYPES } = require('../src/constants/payments');
const {
  STORAGE_CLEANUP_MODES,
  STORAGE_CLEANUP_NAMESPACES,
  STORAGE_CLEANUP_TRIGGERS
} = require('../src/constants/storage-cleanup');
const {
  cleanupOrphanFulfillmentEvidence,
  executeFulfillmentEvidenceCleanup
} = require('../src/modules/fulfillment-evidence/fulfillment-evidence-cleanup.service');
const fulfillmentEvidenceService = require('../src/modules/fulfillment-evidence/fulfillment-evidence.service');
const { resolveStoredFile } = require('../src/utils/file-storage');
const objectStorage = require('../src/utils/storage/object-storage');

const fixture = {
  buyerId: crypto.randomUUID(),
  sellerId: crypto.randomUUID(),
  assetId: crypto.randomUUID(),
  availabilityId: crypto.randomUUID(),
  rentalId: crypto.randomUUID()
};

const buyerAuth = { userId: fixture.buyerId, roles: [ROLES.BUYER] };
const sellerAuth = { userId: fixture.sellerId, roles: [ROLES.VENDOR] };

async function seedFixture() {
  const bookingStartAt = new Date(Date.now() - 4 * 60 * 60 * 1000);
  const bookingEndAt = new Date(Date.now() + 4 * 60 * 60 * 1000);

  await prisma.user.createMany({
    data: [
      {
        id: fixture.buyerId,
        name: 'Evidence Integration Buyer',
        email: `evidence-buyer-${fixture.buyerId}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      },
      {
        id: fixture.sellerId,
        name: 'Evidence Integration Seller',
        email: `evidence-seller-${fixture.sellerId}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      }
    ]
  });

  await prisma.asset.create({
    data: {
      id: fixture.assetId,
      ownerId: fixture.sellerId,
      name: 'Evidence Integration Venue',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Jakarta'
    }
  });

  await prisma.assetAvailability.create({
    data: {
      id: fixture.availabilityId,
      assetId: fixture.assetId,
      status: 'RESERVED',
      startAt: bookingStartAt,
      endAt: bookingEndAt,
      priceAmount: 750000,
      currency: 'IDR'
    }
  });

  await prisma.rentalOrder.create({
    data: {
      id: fixture.rentalId,
      buyerId: fixture.buyerId,
      vendorId: fixture.sellerId,
      assetId: fixture.assetId,
      availabilityId: fixture.availabilityId,
      bookingStartAt,
      bookingEndAt,
      unitPriceAmount: 750000,
      durationUnit: 'booking',
      billableUnits: 1,
      priceAmount: 750000,
      currency: 'IDR',
      status: 'CONFIRMED',
      specificationSnapshot: { version: 1 },
      confirmedAt: new Date()
    }
  });
}

async function cleanupFixture() {
  await prisma.storageCleanupRun.deleteMany({
    where: { namespace: STORAGE_CLEANUP_NAMESPACES.FULFILLMENT_EVIDENCE }
  });
  await prisma.rentalOrder.deleteMany({ where: { id: fixture.rentalId } });
  await prisma.assetAvailability.deleteMany({ where: { id: fixture.availabilityId } });
  await prisma.asset.deleteMany({ where: { id: fixture.assetId } });
  await prisma.user.deleteMany({
    where: { id: { in: [fixture.buyerId, fixture.sellerId] } }
  });
}

describe('PostgreSQL fulfillment evidence lifecycle', () => {
  beforeAll(async () => {
    await fs.mkdir(uploadRoot, { recursive: true });
    await seedFixture();
  });

  afterAll(async () => {
    await cleanupFixture();
    await fs.rm(uploadRoot, { recursive: true, force: true });
    delete process.env.UPLOAD_ROOT;
    await prisma.$disconnect();
  });

  it('persists, shares, audits, and removes a private fulfillment document', async () => {
    const documentBuffer = Buffer.from('%PDF-1.7\n%integration fulfillment evidence');
    const uploaded = await fulfillmentEvidenceService.upload(
      PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      fixture.rentalId,
      sellerAuth,
      { note: 'Berita acara serah terima telah ditandatangani.' },
      {
        originalname: '../berita-acara.pdf',
        mimetype: 'application/pdf',
        buffer: documentBuffer,
        size: documentBuffer.length
      }
    );

    expect(uploaded).toMatchObject({
      targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      rentalOrderId: fixture.rentalId,
      uploaderId: fixture.sellerId,
      originalName: 'berita-acara.pdf',
      mimeType: 'application/pdf',
      sizeBytes: documentBuffer.length,
      note: 'Berita acara serah terima telah ditandatangani.'
    });

    const buyerEvidence = await fulfillmentEvidenceService.list(
      PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      fixture.rentalId,
      buyerAuth
    );
    expect(buyerEvidence).toHaveLength(1);
    expect(buyerEvidence[0].id).toBe(uploaded.id);

    const download = await fulfillmentEvidenceService.getDocument(
      PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      fixture.rentalId,
      uploaded.id,
      buyerAuth
    );
    await expect(fs.readFile(download.absolutePath)).resolves.toEqual(documentBuffer);

    const storedRecord = await prisma.fulfillmentEvidence.findUnique({
      where: { id: uploaded.id }
    });
    const storedPath = resolveStoredFile(storedRecord.storageUrl).absolutePath;
    const addedTimeline = await prisma.orderTimelineEvent.findFirst({
      where: {
        rentalOrderId: fixture.rentalId,
        eventType: 'EVIDENCE_ADDED'
      }
    });
    expect(addedTimeline?.metadata).toMatchObject({ evidenceId: uploaded.id });
    const buyerNotification = await prisma.notification.findFirst({
      where: {
        userId: fixture.buyerId,
        type: 'FULFILLMENT_EVIDENCE_ADDED',
        referenceType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
        referenceId: fixture.rentalId
      },
      include: {
        outboxEvent: true
      }
    });
    expect(buyerNotification).toMatchObject({
      title: 'Bukti layanan ditambahkan',
      message: 'berita-acara.pdf ditambahkan sebagai bukti pemenuhan pesanan.',
      outboxEvent: {
        status: 'PENDING'
      }
    });

    await fulfillmentEvidenceService.remove(
      PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      fixture.rentalId,
      uploaded.id,
      sellerAuth
    );

    await expect(fs.access(storedPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(prisma.fulfillmentEvidence.findUnique({ where: { id: uploaded.id } })).resolves.toBeNull();
    await expect(
      prisma.orderTimelineEvent.count({
        where: {
          rentalOrderId: fixture.rentalId,
          eventType: 'EVIDENCE_REMOVED'
        }
      })
    ).resolves.toBe(1);
  });

  it('previews and deletes an orphan only after its retention window', async () => {
    const storedObject = await objectStorage.putObject(
      `fulfillment-evidence/orphan-${crypto.randomUUID()}.pdf`,
      Buffer.from('%PDF-1.7\norphan integration evidence')
    );
    const absolutePath = resolveStoredFile(storedObject.storageUrl).absolutePath;
    const now = new Date();
    const oldTimestamp = new Date(now.getTime() - 48 * 60 * 60 * 1000);
    await fs.utimes(absolutePath, oldTimestamp, oldTimestamp);
    const [storedInventory, referenceCount] = await Promise.all([
      objectStorage.listObjects('fulfillment-evidence'),
      prisma.fulfillmentEvidence.count({ where: { storageUrl: storedObject.storageUrl } })
    ]);
    const orphanInventory = storedInventory.find((object) => object.storageUrl === storedObject.storageUrl);
    expect(orphanInventory?.modifiedAt instanceof Date).toBe(true);
    expect(orphanInventory?.modifiedAt.getTime()).toBeLessThan(now.getTime() - 24 * 60 * 60 * 1000);
    expect(referenceCount).toBe(0);
    const directPreview = await cleanupOrphanFulfillmentEvidence({
      now,
      minAgeHours: 24,
      batchSize: 10,
      dryRun: true
    });
    expect(directPreview.scanned).toBe(1);
    expect(directPreview.eligible).toBe(1);
    expect(directPreview).toMatchObject({ orphaned: 1, planned: 1 });

    const preview = await executeFulfillmentEvidenceCleanup({
      mode: STORAGE_CLEANUP_MODES.DRY_RUN,
      trigger: STORAGE_CLEANUP_TRIGGERS.ADMIN,
      actorId: fixture.sellerId,
      now,
      minAgeHours: 24,
      batchSize: 10
    });

    expect(preview).toMatchObject({
      namespace: STORAGE_CLEANUP_NAMESPACES.FULFILLMENT_EVIDENCE,
      mode: STORAGE_CLEANUP_MODES.DRY_RUN,
      status: 'SUCCEEDED',
      result: {
        orphaned: 1,
        planned: 1,
        attempted: 0,
        deleted: 0
      }
    });
    await expect(fs.access(absolutePath)).resolves.toBeUndefined();

    const cleanup = await executeFulfillmentEvidenceCleanup({
      mode: STORAGE_CLEANUP_MODES.DELETE,
      trigger: STORAGE_CLEANUP_TRIGGERS.SCHEDULED,
      now,
      minAgeHours: 24,
      batchSize: 10
    });

    expect(cleanup).toMatchObject({
      namespace: STORAGE_CLEANUP_NAMESPACES.FULFILLMENT_EVIDENCE,
      mode: STORAGE_CLEANUP_MODES.DELETE,
      status: 'SUCCEEDED',
      result: {
        attempted: 1,
        deleted: 1,
        failed: 0
      }
    });
    await expect(fs.access(absolutePath)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
