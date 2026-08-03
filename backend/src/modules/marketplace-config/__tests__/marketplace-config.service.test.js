jest.mock('../../../config/prisma', () => ({
  assetAvailability: {
    findFirst: jest.fn()
  },
  auction: {
    findFirst: jest.fn()
  },
  bid: {
    findFirst: jest.fn()
  },
  marketplaceConfig: {
    create: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn()
  },
  order: {
    findFirst: jest.fn()
  },
  payment: {
    findFirst: jest.fn()
  },
  rentalOrder: {
    findFirst: jest.fn()
  },
  serviceRequest: {
    findFirst: jest.fn()
  },
  wallet: {
    findFirst: jest.fn()
  }
}));

jest.mock('../../audit-logs/audit-log.service', () => ({
  createSafely: jest.fn()
}));

const prisma = require('../../../config/prisma');
const ROLES = require('../../../constants/roles');
const auditLogService = require('../../audit-logs/audit-log.service');
const marketplaceConfigService = require('../marketplace-config.service');

const configId = '11111111-1111-4111-8111-111111111111';
const adminAuth = {
  userId: '22222222-2222-4222-8222-222222222222',
  roles: [ROLES.ADMIN]
};

function createConfig(overrides = {}) {
  return {
    id: configId,
    listingApprovalRequired: true,
    sellerKybRequired: true,
    buyerKycRequired: false,
    buyerKycThresholdAmount: null,
    marketplaceMode: 'MULTI_SELLER',
    defaultCurrency: 'IDR',
    paymentSimulationMode: 'WALLET',
    createdAt: new Date('2026-07-13T00:00:00.000Z'),
    updatedAt: new Date('2026-07-13T00:00:00.000Z'),
    ...overrides
  };
}

describe('Marketplace config service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('creates a default config when none exists', async () => {
    prisma.marketplaceConfig.findFirst.mockResolvedValue(null);
    prisma.marketplaceConfig.create.mockResolvedValue(createConfig());

    const result = await marketplaceConfigService.get();

    expect(prisma.marketplaceConfig.create).toHaveBeenCalledWith({
      data: marketplaceConfigService.DEFAULT_CONFIG
    });
    expect(result.listingApprovalRequired).toBe(true);
    expect(result.defaultCurrency).toBe('IDR');
  });

  it('updates marketplace config and writes an audit log', async () => {
    prisma.marketplaceConfig.findFirst.mockResolvedValue(createConfig());
    prisma.marketplaceConfig.update.mockResolvedValue(
      createConfig({
        buyerKycRequired: true,
        buyerKycThresholdAmount: 5000000
      })
    );

    const result = await marketplaceConfigService.update(adminAuth, {
      buyerKycRequired: true,
      buyerKycThresholdAmount: 5000000
    });

    expect(prisma.marketplaceConfig.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: configId
        },
        data: {
          buyerKycRequired: true,
          buyerKycThresholdAmount: 5000000
        }
      })
    );
    expect(auditLogService.createSafely).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'MARKETPLACE_CONFIG_UPDATED',
        actorId: adminAuth.userId,
        entityId: configId
      })
    );
    expect(result.buyerKycRequired).toBe(true);
  });

  it('allows changing default currency before currency-bound data exists', async () => {
    prisma.marketplaceConfig.findFirst.mockResolvedValue(createConfig());
    prisma.marketplaceConfig.update.mockResolvedValue(
      createConfig({
        defaultCurrency: 'USD'
      })
    );

    const result = await marketplaceConfigService.update(adminAuth, {
      defaultCurrency: 'USD'
    });

    expect(prisma.marketplaceConfig.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          defaultCurrency: 'USD'
        }
      })
    );
    expect(result.defaultCurrency).toBe('USD');
  });

  it('rejects changing default currency after a wallet exists', async () => {
    prisma.marketplaceConfig.findFirst.mockResolvedValue(createConfig());
    prisma.wallet.findFirst.mockResolvedValue({
      id: '33333333-3333-4333-8333-333333333333'
    });

    await expect(
      marketplaceConfigService.update(adminAuth, {
        defaultCurrency: 'USD'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Default currency cannot be changed after currency-bound marketplace data exists'
    });

    expect(prisma.marketplaceConfig.update).not.toHaveBeenCalled();
    expect(auditLogService.createSafely).not.toHaveBeenCalled();
  });
});
