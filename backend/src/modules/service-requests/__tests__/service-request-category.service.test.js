const { assertRequestCategory, REQUEST_CATEGORY_REQUIRED } = require('../service-request-category.service');

describe('request category commitment guard', () => {
  const categoryId = '11111111-1111-4111-8111-111111111111';
  let client;
  beforeEach(() => {
    client = { $queryRaw: jest.fn() };
  });

  it.each([undefined, null, ''])('rejects missing input %s before querying', async (id) => {
    await expect(assertRequestCategory(client, id)).rejects.toMatchObject({
      statusCode: 400,
      message: REQUEST_CATEGORY_REQUIRED
    });
    expect(client.$queryRaw).not.toHaveBeenCalled();
  });

  it('returns a recoverable legacy conflict rather than accepting an uncategorized bid', async () => {
    await expect(assertRequestCategory(client, null, 409)).rejects.toMatchObject({
      statusCode: 409,
      message:
        'Kebutuhan ini belum memiliki kategori. Minta Buyer memperbaiki kategori sebelum melanjutkan lelang.'
    });
    expect(client.$queryRaw).not.toHaveBeenCalled();
  });

  it.each([
    { rows: [] },
    { rows: [{ id: categoryId, status: 'ARCHIVED' }] },
    { rows: [{ id: categoryId, status: 'DRAFT' }] }
  ])('rejects unavailable category rows $rows', async ({ rows }) => {
    client.$queryRaw.mockResolvedValue(rows);
    await expect(assertRequestCategory(client, categoryId)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('locks and returns the active category using a bound identifier', async () => {
    const category = { id: categoryId, status: 'ACTIVE' };
    client.$queryRaw.mockResolvedValue([category]);
    await expect(assertRequestCategory(client, categoryId)).resolves.toBe(category);
    const [sql, id] = client.$queryRaw.mock.calls[0];
    expect(sql.join('')).toContain('FOR SHARE');
    expect(sql.join('')).not.toContain(categoryId);
    expect(id).toBe(categoryId);
  });
});
