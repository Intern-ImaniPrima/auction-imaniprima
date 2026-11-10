const { createCategorySchema, updateCategorySchema } = require('../category.validation');

describe('category validation', () => {
  it('defaults the pricing unit of a new category to a day', () => {
    expect(createCategorySchema.parse({ name: 'Sewa Ruang' }).durationUnit).toBe('day');
  });

  it('leaves the pricing unit alone when an update does not mention it', () => {
    expect(updateCategorySchema.parse({ name: 'Sewa Ruang & Venue' })).toEqual({
      name: 'Sewa Ruang & Venue'
    });
  });

  it('still accepts an explicit pricing unit on update', () => {
    expect(updateCategorySchema.parse({ durationUnit: 'hour' })).toEqual({ durationUnit: 'hour' });
  });
});
