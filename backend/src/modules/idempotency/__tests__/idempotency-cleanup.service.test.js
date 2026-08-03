jest.mock('../../../config/prisma', () => ({
  idempotencyRecord: {
    deleteMany: jest.fn(),
    findMany: jest.fn()
  }
}));

const prisma = require('../../../config/prisma');
const { cleanupExpiredRecords } = require('../idempotency-cleanup.service');

describe('Idempotency cleanup service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('deletes an ordered batch older than the retention cutoff', async () => {
    const now = new Date('2026-07-15T08:00:00.000Z');
    const cutoff = new Date('2026-07-14T08:00:00.000Z');
    prisma.idempotencyRecord.findMany.mockResolvedValue([{ id: 'record-1' }, { id: 'record-2' }]);
    prisma.idempotencyRecord.deleteMany.mockResolvedValue({ count: 2 });

    const result = await cleanupExpiredRecords({
      now,
      retentionHours: 24,
      batchSize: 100
    });

    expect(prisma.idempotencyRecord.findMany).toHaveBeenCalledWith({
      where: {
        createdAt: {
          lt: cutoff
        }
      },
      orderBy: {
        createdAt: 'asc'
      },
      take: 100,
      select: {
        id: true
      }
    });
    expect(prisma.idempotencyRecord.deleteMany).toHaveBeenCalledWith({
      where: {
        id: {
          in: ['record-1', 'record-2']
        },
        createdAt: {
          lt: cutoff
        }
      }
    });
    expect(result).toEqual({
      scanned: 2,
      deleted: 2,
      cutoff
    });
  });

  it('does not issue a delete when no expired records are found', async () => {
    prisma.idempotencyRecord.findMany.mockResolvedValue([]);

    const result = await cleanupExpiredRecords({
      now: new Date('2026-07-15T08:00:00.000Z'),
      retentionHours: 24,
      batchSize: 100
    });

    expect(prisma.idempotencyRecord.deleteMany).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      scanned: 0,
      deleted: 0
    });
  });

  it('rejects invalid cleanup limits before querying the database', async () => {
    await expect(
      cleanupExpiredRecords({
        retentionHours: 24,
        batchSize: 0
      })
    ).rejects.toThrow('batchSize must be a positive integer');

    expect(prisma.idempotencyRecord.findMany).not.toHaveBeenCalled();
  });
});
