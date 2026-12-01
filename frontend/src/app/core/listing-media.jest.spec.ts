import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { environment } from '../../environments/environment';
import {
  listingImageUrl,
  listingMediaThumbnailUrl,
  listingPhotoCredit,
  listingThumbnailUrl,
} from './listing-media';

describe('listingImageUrl', () => {
  const defaultApiBaseUrl = environment.apiBaseUrl;
  beforeEach(() => {
    environment.apiBaseUrl = 'http://localhost:3000/api/v1';
  });
  afterEach(() => {
    environment.apiBaseUrl = defaultApiBaseUrl;
  });

  it('resolves uploaded produk media against the browser origin with a relative API', () => {
    environment.apiBaseUrl = '/api/v1';
    const asset = {
      media: [
        {
          id: 'media-relative',
          assetId: 'asset-relative',
          url: '/uploads/listings/primary.webp',
          thumbnailUrl: '/uploads/listings/thumb.webp',
          originalName: 'primary.jpg',
          mimeType: 'image/webp',
          sizeBytes: 100,
          sortOrder: 0,
          createdAt: '2026-10-13T00:00:00.000Z',
        },
      ],
      metadata: null,
    };
    expect(listingImageUrl(asset)).toBe(`${window.location.origin}/uploads/listings/primary.webp`);
    expect(listingThumbnailUrl(asset)).toBe(
      `${window.location.origin}/uploads/listings/thumb.webp`,
    );
  });

  it('accepts local marketplace assets and secure remote images', () => {
    expect(
      listingImageUrl({ metadata: { imageUrl: '/images/marketplace/courier-service.jpg' } }),
    ).toBe('/images/marketplace/courier-service.jpg');
    expect(listingImageUrl({ metadata: { imageUrl: 'https://cdn.example.com/listing.jpg' } })).toBe(
      'https://cdn.example.com/listing.jpg',
    );
  });

  it('prefers the first uploaded produk image and resolves it against the backend origin', () => {
    expect(
      listingImageUrl({
        metadata: { imageUrl: '/images/legacy.jpg' },
        media: [
          {
            id: 'media-2',
            assetId: 'asset-1',
            url: '/uploads/listings/second.webp',
            originalName: 'second.webp',
            mimeType: 'image/webp',
            sizeBytes: 200,
            sortOrder: 2,
            createdAt: '2026-08-03T02:00:00.000Z',
          },
          {
            id: 'media-1',
            assetId: 'asset-1',
            url: '/uploads/listings/primary.png',
            originalName: 'primary.png',
            mimeType: 'image/png',
            sizeBytes: 100,
            sortOrder: 0,
            createdAt: '2026-08-03T01:00:00.000Z',
          },
        ],
      }),
    ).toBe('http://localhost:3000/uploads/listings/primary.png');
  });

  it('normalizes surrounding whitespace', () => {
    expect(listingImageUrl({ metadata: { imageUrl: '  /images/listing.jpg  ' } })).toBe(
      '/images/listing.jpg',
    );
  });

  it('uses an optimized thumbnail and falls back to the primary image', () => {
    const media = {
      id: 'media-1',
      assetId: 'asset-1',
      url: '/uploads/listings/primary.webp',
      thumbnailUrl: '/uploads/listings/primary-thumb.webp',
      originalName: 'primary.jpg',
      mimeType: 'image/webp',
      sizeBytes: 100,
      sortOrder: 0,
      createdAt: '2026-08-03T01:00:00.000Z',
    };

    expect(listingMediaThumbnailUrl(media)).toBe(
      'http://localhost:3000/uploads/listings/primary-thumb.webp',
    );
    expect(listingMediaThumbnailUrl({ ...media, thumbnailUrl: null })).toBe(
      'http://localhost:3000/uploads/listings/primary.webp',
    );
    expect(listingThumbnailUrl({ media: [media], metadata: null })).toBe(
      'http://localhost:3000/uploads/listings/primary-thumb.webp',
    );
  });

  it('uses the 480px copy of a static catalogue photo only where one was generated', () => {
    expect(
      listingThumbnailUrl({ metadata: { imageUrl: '/images/marketplace/courier-service.jpg' } }),
    ).toBe('/images/marketplace/thumbs/courier-service.jpg');
    expect(
      listingImageUrl({ metadata: { imageUrl: '/images/marketplace/courier-service.jpg' } }),
    ).toBe('/images/marketplace/courier-service.jpg');
    expect(
      listingThumbnailUrl({ metadata: { imageUrl: '/images/marketplace/not-generated.jpg' } }),
    ).toBe('/images/marketplace/not-generated.jpg');
  });

  it('rejects unsafe, malformed, and missing image URLs', () => {
    expect(listingImageUrl({ metadata: { imageUrl: 'javascript:alert(1)' } })).toBeNull();
    expect(
      listingImageUrl({ metadata: { imageUrl: 'http://example.com/listing.jpg' } }),
    ).toBeNull();
    expect(listingImageUrl({ metadata: { imageUrl: '//example.com/listing.jpg' } })).toBeNull();
    expect(listingImageUrl({ metadata: { imageUrl: '/images/listing photo.jpg' } })).toBeNull();
    expect(listingImageUrl({ metadata: { imageUrl: 42 } })).toBeNull();
    expect(listingImageUrl({ metadata: null })).toBeNull();
    expect(listingImageUrl(undefined)).toBeNull();
  });
});

describe('listingPhotoCredit', () => {
  it('returns author, licence and https links from produk metadata', () => {
    expect(
      listingPhotoCredit({
        media: [],
        metadata: {
          photoCredit: {
            author: 'Jane Doe',
            licence: 'CC BY-SA 4.0',
            source: 'https://commons.wikimedia.org/wiki/File:Excavator.jpg',
            licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
          },
        },
      }),
    ).toEqual({
      author: 'Jane Doe',
      licence: 'CC BY-SA 4.0',
      sourceUrl: 'https://commons.wikimedia.org/wiki/File:Excavator.jpg',
      licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    });
  });

  it('drops unsafe links and replaces a notice-length author with an empty name', () => {
    expect(
      listingPhotoCredit({
        media: [],
        metadata: {
          photoCredit: {
            author: 'x'.repeat(120),
            licence: 'CC BY 2.0',
            source: 'javascript:alert(1)',
            licenceUrl: 'http://creativecommons.org/licenses/by/2.0',
          },
        },
      }),
    ).toEqual({ author: '', licence: 'CC BY 2.0', sourceUrl: null, licenceUrl: null });
  });

  it('returns null without a licence', () => {
    expect(
      listingPhotoCredit({ media: [], metadata: { photoCredit: { author: 'A' } } }),
    ).toBeNull();
    expect(listingPhotoCredit({ media: [], metadata: null })).toBeNull();
  });
});
