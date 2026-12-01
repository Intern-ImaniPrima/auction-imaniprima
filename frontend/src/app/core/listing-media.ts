import { environment } from '../../environments/environment';
import { AssetMedia, AvailabilityAsset } from './models';
import { STATIC_THUMBNAILS } from './static-thumbnails';

type ListingMediaSource = Pick<AvailabilityAsset, 'media' | 'metadata'> | null | undefined;

function normalizedImageUrl(value: unknown, uploadedMedia = false): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalizedUrl = value.trim();

  if (/^https:\/\/[^\s]+$/i.test(normalizedUrl)) {
    return normalizedUrl;
  }

  if (!/^\/(?!\/)[^\s]+$/.test(normalizedUrl)) {
    return null;
  }

  if (!uploadedMedia || !normalizedUrl.startsWith('/uploads/listings/')) {
    return normalizedUrl;
  }

  try {
    const browserOrigin = globalThis.location?.origin || 'http://localhost';
    const apiOrigin = new URL(environment.apiBaseUrl, browserOrigin).origin;
    return new URL(normalizedUrl, apiOrigin).toString();
  } catch {
    return null;
  }
}

export function listingMediaUrl(media: AssetMedia | null | undefined): string | null {
  return normalizedImageUrl(media?.url, true);
}

export function listingMediaThumbnailUrl(media: AssetMedia | null | undefined): string | null {
  return normalizedImageUrl(media?.thumbnailUrl, true) || listingMediaUrl(media);
}

export function listingImageUrl(asset: ListingMediaSource): string | null {
  const primaryMedia = [...(asset?.media || [])].sort(
    (left, right) => left.sortOrder - right.sortOrder,
  )[0];
  const uploadedImageUrl = listingMediaUrl(primaryMedia);

  if (uploadedImageUrl) {
    return uploadedImageUrl;
  }

  const imageUrl = asset?.metadata?.['imageUrl'];
  return normalizedImageUrl(imageUrl);
}

export function listingThumbnailUrl(asset: ListingMediaSource): string | null {
  const primaryMedia = [...(asset?.media || [])].sort(
    (left, right) => left.sortOrder - right.sortOrder,
  )[0];
  const uploadedThumbnailUrl = listingMediaThumbnailUrl(primaryMedia);

  if (uploadedThumbnailUrl) {
    return uploadedThumbnailUrl;
  }

  const imageUrl = normalizedImageUrl(asset?.metadata?.['imageUrl']);
  // Static catalogue photos are 1,200px or more; thumbnails use their 480px copy.
  return imageUrl && STATIC_THUMBNAILS.has(imageUrl)
    ? imageUrl.replace(/\/([^/]+)$/, '/thumbs/$1')
    : imageUrl;
}

export interface PhotoCredit {
  author: string;
  licence: string;
  sourceUrl: string | null;
  licenceUrl: string | null;
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

// Attribution for a reused photo (for example CC BY or CC BY-SA). Only https links are rendered;
// an author field that holds a long notice instead of a name falls back to the source link.
export function listingPhotoCredit(asset: ListingMediaSource): PhotoCredit | null {
  const raw = asset?.metadata?.['photoCredit'];
  if (!raw || typeof raw !== 'object') return null;
  const credit = raw as Record<string, unknown>;
  const licence = typeof credit['licence'] === 'string' ? credit['licence'].trim() : '';
  if (!licence || licence.length > 40) return null;
  const author = typeof credit['author'] === 'string' ? credit['author'].trim() : '';
  return {
    author: author.length > 0 && author.length <= 60 ? author : '',
    licence,
    sourceUrl: httpsUrl(credit['source']),
    licenceUrl: httpsUrl(credit['licenceUrl']),
  };
}
