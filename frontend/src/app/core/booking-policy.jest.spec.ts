import { describe, expect, it } from '@jest/globals';
import { buyerNeedsVerification } from './booking-policy';
import { BookingPolicy } from './models';
const policy: BookingPolicy = {
  userId: 'buyer',
  verificationStatus: 'UNVERIFIED',
  buyerKycRequired: false,
  sellerKybRequired: true,
  buyerKycThresholdAmount: 5000000,
  listingApprovalRequired: true,
  defaultCurrency: 'IDR',
};
describe('Early Buyer verification advice', () => {
  it('requires KYC starting exactly at the threshold, including deposit', () => {
    expect(buyerNeedsVerification(policy, 4999999)).toBe(false);
    expect(buyerNeedsVerification(policy, 5000000)).toBe(true);
    expect(buyerNeedsVerification({ ...policy, verificationStatus: 'VERIFIED' }, 6000000)).toBe(
      false,
    );
  });
  it('honors mandatory KYC and leaves unknown policy to the server', () => {
    expect(buyerNeedsVerification({ ...policy, buyerKycRequired: true }, 1)).toBe(true);
    expect(buyerNeedsVerification(null, 6000000)).toBe(false);
  });
});
