jest.mock('../../config/prisma', () => ({
  $queryRaw: jest.fn(),
  asset: { findUnique: jest.fn() },
  fulfillmentEvidence: { count: jest.fn() },
  rentalOrder: { findUnique: jest.fn() },
  order: { findUnique: jest.fn() }
}));
jest.mock('../../utils/storage/object-storage', () => ({
  checkHealth: jest.fn(),
  providerName: 'local'
}));
jest.mock('../../utils/upload-scanner', () => ({
  checkHealth: jest.fn()
}));
jest.mock('../../modules/auth/auth-email.service', () => ({
  getConfigurationStatus: () => ({ status: 'ok', provider: 'preview' })
}));
jest.mock('../../modules/auth/auth-email-outbox-crypto', () => ({
  getEncryptionConfigurationStatus: () => ({ status: 'ok' })
}));
jest.mock('../../modules/marketplace-config/marketplace-policy.service', () => ({
  assertSellerEligible: jest.fn().mockResolvedValue({ sellerKybRequired: false })
}));

const prisma = require('../../config/prisma');
const objectStorage = require('../../utils/storage/object-storage');
const uploadScanner = require('../../utils/upload-scanner');
const { serializeBid } = require('../../modules/bids/bid.serializer');
const { serializeAvailableSlot } = require('../../modules/rentals/rental.serializer');
const { serializeAvailability } = require('../../modules/availabilities/availability.serializer');
const { getReadiness, checkDatabase, resetHealthCache } = require('../../modules/health/health.service');
const { validateSecurityConfiguration } = require('../../config/security-policy');
const assetMediaService = require('../../modules/assets/asset-media.service');
const fulfillmentEvidenceService = require('../../modules/fulfillment-evidence/fulfillment-evidence.service');

describe('Adversarial security remediation (SEC-01/02/03/04/07)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetHealthCache();
    prisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    objectStorage.checkHealth.mockResolvedValue({ status: 'ok' });
    uploadScanner.checkHealth.mockResolvedValue({ status: 'disabled', provider: 'disabled' });
  });

  it('SEC-01: redacts bidder.email for non-self Buyer viewers while keeping it for self and Admin', () => {
    const bid = {
      id: 'bid-1',
      auctionId: 'auc-1',
      bidderId: 'seller-1',
      amount: 150000,
      currency: 'IDR',
      status: 'ACTIVE',
      bidder: {
        id: 'seller-1',
        name: 'Seller Satu',
        email: 'seller-private@example.invalid',
        verificationStatus: 'VERIFIED'
      }
    };

    expect(serializeBid(bid, { userId: 'buyer-1', roles: ['BUYER'] }).bidder.email).toBeNull();
    expect(serializeBid(bid, { userId: 'seller-1', roles: ['VENDOR'] }).bidder.email).toBe(
      'seller-private@example.invalid'
    );
    expect(serializeBid(bid, { userId: 'admin-1', roles: ['ADMIN'] }).bidder.email).toBe(
      'seller-private@example.invalid'
    );
  });

  it('SEC-02: strips internal availability notes from available-slots and public catalog supply DTOs', () => {
    const slot = {
      id: 'slot-1',
      assetId: 'asset-1',
      status: 'AVAILABLE',
      startAt: new Date('2026-12-05T00:00:00Z'),
      endAt: new Date('2026-12-10T00:00:00Z'),
      priceAmount: 250000,
      currency: 'IDR',
      notes: 'Internal seller gate code 9988',
      asset: {
        id: 'asset-1',
        ownerId: 'seller-1',
        name: 'Truk Box',
        owner: { id: 'seller-1', name: 'Seller', email: 'seller@example.invalid' }
      }
    };

    const availableSlotDto = serializeAvailableSlot(slot);
    expect(availableSlotDto.notes).toBeNull();
    expect(availableSlotDto.asset.owner.email).toBeNull();

    const catalogSlotDto = serializeAvailability(slot, { includeNotes: false });
    expect(catalogSlotDto.notes).toBeNull();

    const ownerSlotDto = serializeAvailability(slot);
    expect(ownerSlotDto.notes).toBe('Internal seller gate code 9988');
  });

  it('SEC-03: caches and coalesces readiness and db probes within TTL to prevent per-request fanout', async () => {
    const results = await Promise.all([getReadiness(), getReadiness(), getReadiness(), getReadiness()]);
    expect(results.every((entry) => entry.ready)).toBe(true);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(objectStorage.checkHealth).toHaveBeenCalledTimes(1);
    expect(uploadScanner.checkHealth).toHaveBeenCalledTimes(1);

    await getReadiness();
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);

    await Promise.all([checkDatabase(), checkDatabase(), checkDatabase()]);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('SEC-04: rejects authDeliveryPreviewEnabled when non-loopback origins are configured even in development', () => {
    const baseConfig = {
      nodeEnv: 'development',
      deploymentProfile: 'public',
      frontendBaseUrl: 'https://demo.trycloudflare.com',
      corsAllowedOrigins: 'https://demo.trycloudflare.com',
      authDeliveryPreviewEnabled: true,
      passwordBreachProvider: 'local',
      passwordBreachTimeoutMs: 5000,
      jwtIssuer: 'imani-marketplace',
      jwtAccessAudience: 'imani-marketplace-api',
      jwtRefreshAudience: 'imani-marketplace-refresh',
      authRateLimitWindowMs: 900000,
      authRateLimitMax: 20,
      mutationRateLimitWindowMs: 60000,
      mutationRateLimitMax: 120,
      authLockTimeoutMs: 3000,
      trustProxyHops: 1,
      uploadScanProvider: 'disabled'
    };

    expect(() => validateSecurityConfiguration(baseConfig)).toThrow(/non-loopback/i);
    expect(() =>
      validateSecurityConfiguration({ ...baseConfig, authDeliveryPreviewEnabled: false })
    ).not.toThrow();
    expect(() =>
      validateSecurityConfiguration({
        ...baseConfig,
        frontendBaseUrl: 'http://127.0.0.1:4300',
        corsAllowedOrigins: 'http://127.0.0.1:4300'
      })
    ).not.toThrow();
  });

  it('SEC-07: preflightUpload rejects non-owner listing media and non-seller evidence before multipart buffering', async () => {
    prisma.asset.findUnique.mockResolvedValue({
      id: 'asset-1',
      ownerId: 'real-owner',
      status: 'DRAFT',
      media: []
    });

    await expect(
      assetMediaService.preflightUpload(
        'asset-1',
        { userId: 'other-seller', roles: ['VENDOR'] },
        { id: 'other-seller' }
      )
    ).rejects.toMatchObject({ statusCode: 403 });

    prisma.rentalOrder.findUnique.mockResolvedValue({
      id: 'rental-1',
      buyerId: 'buyer-1',
      vendorId: 'real-seller',
      status: 'CONFIRMED'
    });

    await expect(
      fulfillmentEvidenceService.preflightUpload('RENTAL_ORDER', 'rental-1', {
        userId: 'other-seller',
        roles: ['VENDOR']
      })
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
