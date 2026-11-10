import { AvailabilityAsset, OrderSpecificationSnapshot } from './models';

export function showOrderTracking(
  order: {
    trackingMode?: 'NONE' | 'SIMULATED' | null;
    asset?: AvailabilityAsset | null;
    specificationSnapshot?: OrderSpecificationSnapshot | null;
  } | null,
): boolean {
  if (!order) return false;
  if (order.trackingMode != null) return order.trackingMode === 'SIMULATED';
  const asset = order.asset;
  // Current permission takes precedence over historical configuration. Older API responses
  // can still use the frozen mode; absent mode is unknown, not evidence of a fixed asset.
  if (asset?.trackingEnabled !== undefined) return asset.trackingEnabled;
  if (asset?.category?.trackingEnabled === false) return false;
  return (asset?.locationMode ?? order.specificationSnapshot?.listing?.locationMode) !== 'FIXED';
}
