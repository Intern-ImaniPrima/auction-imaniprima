jest.mock('../../../config/prisma', () => ({
  authEmailOutboxEvent: {
    deleteMany: jest.fn(),
    findMany: jest.fn()
  }
}));

const prisma = require('../../../config/prisma');
const {
  cleanupAuthEmailOutboxEvents
} = require('../auth-email-outbox-cleanup.service');

describe('Auth email outbox cleanup service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('deletes a bounded batch of old sent and failed events', async () => {
    const now = new Date('2026-07-29T09:00:00.000Z');
    const cutoff = new Date('2026-07-22T09:00:00.000Z');
    prisma.authEmailOutboxEvent.findMany.mockResolvedValue([
      { id: 'event-1' },
      { id: 'event-2' }
    ]);
    prisma.authEmailOutboxEvent.deleteMany.mockResolvedValue({
      count: 2
    });

    const result = await cleanupAuthEmailOutboxEvents({
      now,
      retentionHours: 168,
      batchSize: 100
    });

    expect(prisma.authEmailOutboxEvent.findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          {
            status: 'SENT',
            sentAt: {
              lt: cutoff
            }
          },
          {
            status: 'FAILED',
            updatedAt: {
              lt: cutoff
            }
          }
        ]
      },
      orderBy: {
        createdAt: 'asc'
      },
      take: 100,
      select: {
        id: true
      }
    });
    expect(prisma.authEmailOutboxEvent.deleteMany).toHaveBeenCalledWith({
      where: {
        id: {
          in: ['event-1', 'event-2']
        },
        status: {
          in: ['SENT', 'FAILED']
        }
      }
    });
    expect(result).toEqual({
      scanned: 2,
      deleted: 2,
      cutoff
    });
  });

  it('leaves active events untouched', async () => {
    prisma.authEmailOutboxEvent.findMany.mockResolvedValue([]);

    const result = await cleanupAuthEmailOutboxEvents({
      now: new Date('2026-07-29T09:00:00.000Z'),
      retentionHours: 168,
      batchSize: 100
    });

    expect(prisma.authEmailOutboxEvent.deleteMany).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      scanned: 0,
      deleted: 0
    });
  });

  it('rejects invalid cleanup options before querying', async () => {
    await expect(
      cleanupAuthEmailOutboxEvents({
        retentionHours: 0,
        batchSize: 0
      })
    ).rejects.toThrow('retentionHours must be a positive number');

    expect(prisma.authEmailOutboxEvent.findMany).not.toHaveBeenCalled();
  });
});
