const { createSchema, updateSchema, listSchema, linkSchema } = require('../inventory-pool.validation');
const { inventoryWhere, inventoryMembers, eventsByAsset } = require('../inventory-members');
const { capacitySegments, inventoryCalendars } = require('../../availabilities/inventory-capacity');

const at = (hour) => new Date(Date.UTC(2099, 0, 1, hour));
const payload = { name: 'Shared equivalent supply', physicalReference: ' fleet-001 ', totalQuantity: 7 };

describe('shared physical inventory contract', () => {
  it('normalizes identity without deriving stock from descriptive attributes', () => {
    expect(createSchema.parse(payload)).toMatchObject({ physicalReference: 'FLEET-001', totalQuantity: 7 });
    expect(listSchema.parse({})).toEqual({ page: 1, limit: 20 });
  });
  it.each([
    { totalQuantity: 0 },
    { totalQuantity: 1.5 },
    { totalQuantity: '7' },
    { totalQuantity: 10001 },
    { physicalReference: 'x' },
    { physicalReference: 'car 001' },
    { physicalReference: 'x'.repeat(65) },
    { physicalReference: '../../outside' },
    { name: '' },
    { ownerId: 'bad' },
    { inventoryPoolId: 'forged' }
  ])('rejects invalid pool creation %j', (invalid) => {
    expect(createSchema.safeParse({ ...payload, ...invalid }).success).toBe(false);
  });
  it('does not accept remapping or ownership changes through patch/link', () => {
    expect(updateSchema.safeParse({}).success).toBe(false);
    expect(updateSchema.safeParse({ ownerId: 'forged' }).success).toBe(false);
    expect(updateSchema.safeParse({ physicalReference: 'OTHER' }).success).toBe(false);
    expect(linkSchema.safeParse({ assetId: 'bad' }).success).toBe(false);
    expect(updateSchema.parse({ totalQuantity: 10 })).toEqual({ totalQuantity: 10 });
  });
  it('selects all aliases for a shared pool, preserving legacy single-listing filters', () => {
    expect(inventoryWhere({ id: 'a' })).toEqual({ assetId: 'a' });
    expect(inventoryWhere({ id: 'a', inventoryPoolId: 'p' })).toEqual({
      asset: { is: { inventoryPoolId: 'p' } }
    });
  });
  it('batch-expands aliases outside the requested category and maps each commitment exactly once', async () => {
    const client = {
      asset: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'a', inventoryPoolId: 'p' },
          { id: 'b', inventoryPoolId: 'p' },
          { id: 'private-alias', inventoryPoolId: 'p' }
        ])
      }
    };
    const targets = await inventoryMembers(client, [
      { id: 'a', inventoryPoolId: 'p' },
      { id: 'b', inventoryPoolId: 'p' },
      { id: 'legacy' }
    ]);
    const grouped = eventsByAsset(
      [
        { assetId: 'a', quantity: 2 },
        { assetId: 'private-alias', quantity: 3 },
        { assetId: 'legacy', quantity: 1 }
      ],
      targets
    );
    expect(grouped.get('a').map((row) => row.quantity)).toEqual([2, 3]);
    expect(grouped.get('b').map((row) => row.quantity)).toEqual([2, 3]);
    expect(grouped.get('legacy').map((row) => row.quantity)).toEqual([1]);
    expect(client.asset.findMany).toHaveBeenCalledTimes(1);
  });
  it('keeps full blocking distinct from a customer reservation', () => {
    const segments = capacitySegments(
      { startAt: at(9), endAt: at(17) },
      [],
      7,
      [],
      [{ startAt: at(10), endAt: at(12) }]
    );
    expect(segments.map((row) => [row.reservedQuantity, row.blockedQuantity, row.availableQuantity])).toEqual(
      [
        [0, 0, 7],
        [0, 7, 0],
        [0, 0, 7]
      ]
    );
  });
  it('caps overlapping sibling blocks at pool size rather than adding fake reservations', () => {
    const segments = capacitySegments(
      { startAt: at(9), endAt: at(17) },
      [],
      1,
      [],
      [
        { startAt: at(10), endAt: at(12) },
        { startAt: at(11), endAt: at(13) }
      ]
    );
    expect(Math.max(...segments.map((row) => row.blockedQuantity))).toBe(1);
    expect(segments.every((row) => row.reservedQuantity === 0)).toBe(true);
  });
  it('exposes aggregate segments for shared quantity-one sources without leaking sibling records', async () => {
    const asset = {
      id: 'a',
      inventoryPoolId: 'p',
      totalQuantity: 1,
      availabilities: [{ id: 'source', status: 'AVAILABLE', startAt: at(9), endAt: at(17) }]
    };
    const client = {
      asset: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'a', inventoryPoolId: 'p' },
          { id: 'b', inventoryPoolId: 'p' }
        ])
      },
      inventoryMaintenance: { findMany: jest.fn().mockResolvedValue([]) },
      assetAvailability: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'private-reservation',
            assetId: 'b',
            status: 'RESERVED',
            quantity: 1,
            startAt: at(10),
            endAt: at(12),
            notes: 'private-note'
          }
        ])
      }
    };
    const [enriched] = await inventoryCalendars(client, [asset]);
    expect(enriched.availabilities).toHaveLength(1);
    expect(enriched.availabilities[0].capacitySegments[1].availableQuantity).toBe(0);
    expect(JSON.stringify(enriched)).not.toContain('private-reservation');
    expect(JSON.stringify(enriched)).not.toContain('private-note');
    expect(asset.availabilities[0].capacitySegments).toBeUndefined();
  });
});
