export interface RequestReferenceImage {
  url: string;
  alt: string;
}

export function requestReferenceImages(
  metadata: Record<string, unknown> | null | undefined,
): RequestReferenceImage[] {
  const images = metadata?.['referenceImages'];
  if (!Array.isArray(images)) return [];
  return images
    .filter((image): image is RequestReferenceImage => {
      if (!image || typeof image !== 'object') return false;
      return (
        typeof image.url === 'string' &&
        /^\/images\/curated\/[a-z0-9-]+\.(jpg|webp)$/.test(image.url) &&
        typeof image.alt === 'string' &&
        image.alt.trim().length > 0 &&
        image.alt.length <= 240
      );
    })
    .slice(0, 8);
}
