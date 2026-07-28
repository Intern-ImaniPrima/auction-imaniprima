import { AvailabilityAsset } from './models';

type ListingMediaSource = Pick<AvailabilityAsset, 'metadata'> | null | undefined;

export function listingImageUrl(asset: ListingMediaSource): string | null {
  const imageUrl = asset?.metadata?.['imageUrl'];

  if (typeof imageUrl !== 'string') {
    return null;
  }

  const normalizedUrl = imageUrl.trim();

  if (/^\/(?!\/)[^\s]+$/.test(normalizedUrl) || /^https:\/\/[^\s]+$/i.test(normalizedUrl)) {
    return normalizedUrl;
  }

  return null;
}
