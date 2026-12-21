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
      message: expect.stringContaining('KYC')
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
      message: expect.stringContaining('KYC')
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
      message: expect.stringContaining('sedang dalam proses peninjauan')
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
          message: expect.stringContaining('Verifikasi usaha')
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
          message: expect.stringContaining('KYC')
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

describe('Buyer KYC refusal messages (business decision 2026-11-11)', () => {
  const buyer = (verificationStatus) => ({ roles: [ROLES.BUYER], verificationStatus });
  const refusal = (user, config, amount = null) =>
    marketplacePolicyService.assertBuyerEligible(user, amount, 'IDR', {
      defaultCurrency: 'IDR',
      buyerKycRequired: false,
      buyerKycThresholdAmount: null,
      ...config
    });

  it('names the amount and the threshold when the transaction reaches the KYC limit', async () => {
    await expect(
      refusal(buyer('UNVERIFIED'), { buyerKycThresholdAmount: 10000000 }, 15000000)
    ).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringMatching(
        /Transaksi Rp15\.000\.000 mencapai batas verifikasi identitas Rp10\.000\.000/
      ),
      errors: expect.objectContaining({ code: 'BUYER_VERIFICATION_REQUIRED', thresholdAmount: 10000000 })
    });
  });

  it('tells a Buyer whose KYC is under review to wait for approval', async () => {
    await expect(refusal(buyer('PENDING'), { buyerKycRequired: true })).rejects.toMatchObject({
      message: expect.stringContaining('sedang dalam proses peninjauan')
    });
  });

  it('tells a rejected Buyer to update the document', async () => {
    await expect(refusal(buyer('REJECTED'), { buyerKycRequired: true })).rejects.toMatchObject({
      message: expect.stringContaining('ditolak. Perbarui dokumen')
    });
  });

  it('points an unverified Buyer to the verification menu when KYC is always required', async () => {
    await expect(refusal(buyer('UNVERIFIED'), { buyerKycRequired: true })).rejects.toMatchObject({
      message: expect.stringContaining('menu Verifikasi KYC')
    });
  });

  it('lets a transaction below the threshold through without KYC', async () => {
    await expect(
      refusal(buyer('UNVERIFIED'), { buyerKycThresholdAmount: 10000000 }, 9999999)
    ).resolves.toBeTruthy();
  });
});
