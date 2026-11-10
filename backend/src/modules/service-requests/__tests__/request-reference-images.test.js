const { createServiceRequestSchema, updateServiceRequestSchema } = require('../service-request.validation');

const request = {
  requestType: 'OTHER',
  title: 'Kebutuhan ruang rapat',
  startAt: '2099-11-02T02:00:00Z',
  endAt: '2099-11-02T05:00:00Z'
};
const image = { url: '/images/curated/room-01.jpg', alt: 'Ilustrasi kebutuhan ruang rapat' };

describe('request reference image boundary', () => {
  test('keeps legacy metadata compatible and permits bounded local references on create/update', () => {
    expect(createServiceRequestSchema.safeParse(request).success).toBe(true);
    expect(
      createServiceRequestSchema.safeParse({
        ...request,
        metadata: { referenceImages: [image], workflow: 'legacy' }
      }).success
    ).toBe(true);
    expect(updateServiceRequestSchema.safeParse({ metadata: { referenceImages: [image] } }).success).toBe(
      true
    );
    expect(updateServiceRequestSchema.safeParse({ metadata: null }).success).toBe(true);
  });
  test.each([
    'https://other.test/photo.jpg',
    '//other.test/photo.jpg',
    'javascript:alert(1)',
    '/images/curated/../secret.jpg',
    '/uploads/verifications/document.jpg'
  ])('rejects unsafe or private reference URL %s', (url) => {
    expect(
      createServiceRequestSchema.safeParse({ ...request, metadata: { referenceImages: [{ ...image, url }] } })
        .success
    ).toBe(false);
  });
  test('rejects duplicates, excessive count, unknown fields and blank descriptions', () => {
    for (const referenceImages of [
      [image, image],
      Array.from({ length: 9 }, (_, index) => ({ ...image, url: `/images/curated/room-${index}.jpg` })),
      [{ ...image, alt: '' }],
      [{ ...image, token: 'private' }]
    ]) {
      expect(updateServiceRequestSchema.safeParse({ metadata: { referenceImages } }).success).toBe(false);
    }
  });
});
