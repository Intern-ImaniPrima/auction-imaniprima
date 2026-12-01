jest.mock('../../marketplace-config/marketplace-config.service', () => ({ ensureConfig: jest.fn() }));
const config = require('../../marketplace-config/marketplace-config.service');
const { getBookingPolicy } = require('../meta.controller');

describe('Own-account booking policy', () => {
  it('returns only public booking rules and the authenticated account status', async () => {
    config.ensureConfig.mockResolvedValue({
      sellerKybRequired: true,
      buyerKycRequired: false,
      buyerKycThresholdAmount: '5000000',
      listingApprovalRequired: true,
      defaultCurrency: 'IDR',
      adminSecret: 'must-not-leak'
    });
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();
    await getBookingPolicy(
      { user: { id: 'own-user', verificationStatus: 'PENDING', passwordHash: 'private' } },
      res,
      next
    );
    expect(next).not.toHaveBeenCalled();
    expect(res.json.mock.calls[0][0].data).toEqual({
      userId: 'own-user',
      verificationStatus: 'PENDING',
      sellerKybRequired: true,
      buyerKycRequired: false,
      buyerKycThresholdAmount: 5000000,
      listingApprovalRequired: true,
      defaultCurrency: 'IDR'
    });
  });
  it('forwards storage failures to the central error boundary', async () => {
    const failure = new Error('unavailable');
    config.ensureConfig.mockRejectedValueOnce(failure);
    const next = jest.fn();
    await getBookingPolicy({ user: { id: 'own-user' } }, {}, next);
    expect(next).toHaveBeenCalledWith(failure);
  });
});
