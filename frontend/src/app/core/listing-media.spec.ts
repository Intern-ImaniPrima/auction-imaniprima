import { listingImageUrl } from './listing-media';

describe('listingImageUrl', () => {
  it('accepts local marketplace assets and secure remote images', () => {
    expect(
      listingImageUrl({ metadata: { imageUrl: '/images/marketplace/courier-service.jpg' } }),
    ).toBe('/images/marketplace/courier-service.jpg');
    expect(listingImageUrl({ metadata: { imageUrl: 'https://cdn.example.com/listing.jpg' } })).toBe(
      'https://cdn.example.com/listing.jpg',
    );
  });

  it('normalizes surrounding whitespace', () => {
    expect(listingImageUrl({ metadata: { imageUrl: '  /images/listing.jpg  ' } })).toBe(
      '/images/listing.jpg',
    );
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
