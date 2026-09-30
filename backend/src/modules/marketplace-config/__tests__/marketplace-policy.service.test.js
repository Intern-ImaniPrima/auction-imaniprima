jest.mock('../marketplace-config.service', () => ({
  ensureConfig: jest.fn()
}));

const ROLES = require('../../../constants/roles');
const marketplaceConfigService = require('../marketplace-config.service');
const marketplacePolicyService = require('../marketplace-policy.service');

function createSeller(overrides = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    roles: [ROLES.VENDOR],
    verificationStatus: 'VERIFIED',
    ...overrides
  };
}

function createBuyer(overrides = {}) {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    roles: [ROLES.BUYER],
    verificationStatus: 'VERIFIED',
    ...overrides
  };
}

const complianceMatrix = [true, false].flatMap((listingApprovalRequired) =>
  [true, false].flatMap((sellerKybRequired) =>
    [true, false].map((buyerKycRequired) => ({
      listingApprovalRequired,
      sellerKybRequired,
      buyerKycRequired
    }))
  )
);

describe('Marketplace policy service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      sellerKybRequired: true,
      buyerKycRequired: false,
      buyerKycThresholdAmount: null,
      defaultCurrency: 'IDR'
    });
  });

  it('uses the configured currency when a transaction omits its currency', async () => {
    await expect(marketplacePolicyService.resolveMarketplaceCurrency()).resolves.toBe('IDR');
  });

  it('rejects a currency that differs from the marketplace default', async () => {
    await expect(marketplacePolicyService.resolveMarketplaceCurrency('USD')).rejects.toMatchObject({
      statusCode: 400,
      message: 'Currency must match marketplace default currency IDR'
    });
  });

  it('requires KYC for every buyer transaction when the global toggle is enabled', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: true,
      buyerKycThresholdAmount: null
    });

    await expect(
      marketplacePolicyService.assertBuyerEligible(
        createBuyer({
          verificationStatus: 'UNVERIFIED'
        }),
        100000
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Buyer account must be verified before continuing this transaction'
    });
  });

  it('requires KYC when the transaction reaches the configured threshold', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: false,
      buyerKycThresholdAmount: 500000
    });

    await expect(
      marketplacePolicyService.assertBuyerEligible(
        createBuyer({
          verificationStatus: 'PENDING'
        }),
        500000
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Buyer account must be verified before continuing this transaction'
    });
  });

  it('allows an unverified buyer below the configured threshold', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: false,
      buyerKycThresholdAmount: 500000
    });

    await expect(
      marketplacePolicyService.assertBuyerEligible(
        createBuyer({
          verificationStatus: 'UNVERIFIED'
        }),
        499999
      )
    ).resolves.toMatchObject({
      buyerKycThresholdAmount: 500000
    });
  });

  it('allows a verified buyer when KYC is required', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: true,
      buyerKycThresholdAmount: null
    });

    await expect(marketplacePolicyService.assertBuyerEligible(createBuyer(), null)).resolves.toMatchObject({
      buyerKycRequired: true
    });
  });

  it('always rejects accounts without the buyer role', async () => {
    await expect(
      marketplacePolicyService.assertBuyerEligible(
        createBuyer({
          roles: [ROLES.VENDOR]
        }),
        100000
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Buyer role is required'
    });

    expect(marketplaceConfigService.ensureConfig).not.toHaveBeenCalled();
  });

  it('allows a verified seller when KYB is required', async () => {
    await expect(marketplacePolicyService.assertSellerEligible(createSeller())).resolves.toMatchObject({
      sellerKybRequired: true
    });
  });

  it('rejects an unverified seller when KYB is required', async () => {
    await expect(
      marketplacePolicyService.assertSellerEligible(
        createSeller({
          verificationStatus: 'PENDING'
        })
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Seller account must be verified before managing marketplace supply'
    });
  });

  it('allows an unverified seller when KYB is disabled', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      sellerKybRequired: false
    });

    await expect(
      marketplacePolicyService.assertSellerEligible(
        createSeller({
          verificationStatus: 'UNVERIFIED'
        })
      )
    ).resolves.toMatchObject({
      sellerKybRequired: false
    });
  });

  it('always rejects accounts without the seller role', async () => {
    await expect(
      marketplacePolicyService.assertSellerEligible(
        createSeller({
          roles: [ROLES.BUYER]
        })
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Seller role is required'
    });

    expect(marketplaceConfigService.ensureConfig).not.toHaveBeenCalled();
  });

  it.each(complianceMatrix)(
    'enforces approval=$listingApprovalRequired sellerKyb=$sellerKybRequired buyerKyc=$buyerKycRequired',
    async ({ listingApprovalRequired, sellerKybRequired, buyerKycRequired }) => {
      const config = {
        listingApprovalRequired,
        sellerKybRequired,
        buyerKycRequired,
        buyerKycThresholdAmount: null,
        defaultCurrency: 'IDR'
      };
      marketplaceConfigService.ensureConfig.mockResolvedValue(config);

      expect(marketplacePolicyService.resolveListingSubmissionStatus(config)).toBe(
        listingApprovalRequired ? 'PENDING_APPROVAL' : 'ACTIVE'
      );

      const unverifiedSellerResult = marketplacePolicyService.assertSellerEligible(
        createSeller({ verificationStatus: 'UNVERIFIED' })
      );
      if (sellerKybRequired) {
        await expect(unverifiedSellerResult).rejects.toMatchObject({
          statusCode: 403,
          message: 'Seller account must be verified before managing marketplace supply'
        });
      } else {
        await expect(unverifiedSellerResult).resolves.toBe(config);
      }

      const unverifiedBuyerResult = marketplacePolicyService.assertBuyerEligible(
        createBuyer({ verificationStatus: 'UNVERIFIED' }),
        500000,
        'IDR'
      );
      if (buyerKycRequired) {
        await expect(unverifiedBuyerResult).rejects.toMatchObject({
          statusCode: 403,
          message: 'Buyer account must be verified before continuing this transaction'
        });
      } else {
        await expect(unverifiedBuyerResult).resolves.toBe(config);
      }

      await expect(marketplacePolicyService.assertSellerEligible(createSeller())).resolves.toBe(config);
      await expect(marketplacePolicyService.assertBuyerEligible(createBuyer(), 500000, 'IDR')).resolves.toBe(
        config
      );
    }
  );
});
