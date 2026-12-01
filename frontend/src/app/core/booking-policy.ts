import { BookingPolicy } from './models';

export function buyerNeedsVerification(policy: BookingPolicy | null, amount: number): boolean {
  return Boolean(
    policy &&
    policy.verificationStatus !== 'VERIFIED' &&
    (policy.buyerKycRequired ||
      (policy.buyerKycThresholdAmount !== null && amount >= policy.buyerKycThresholdAmount)),
  );
}
