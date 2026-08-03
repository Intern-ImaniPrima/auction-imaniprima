jest.mock('../../../config/prisma', () => ({
  notificationOutboxEvent: {
    deleteMany: jest.fn(),
    findMany: jest.fn()
  }
}));

const prisma = require('../../../config/prisma');
const { cleanupPublishedOutboxEvents } = require('../notification-outbox-cleanup.service');

describe('Notification outbox cleanup service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('deletes an ordered batch of published events older than retention', async () => {
    const now = new Date('2026-07-21T08:00:00.000Z');
    const cutoff = new Date('2026-07-14T08:00:00.000Z');
    prisma.notificationOutboxEvent.findMany.mockResolvedValue([{ id: 'event-1' }, { id: 'event-2' }]);
    prisma.notificationOutboxEvent.deleteMany.mockResolvedValue({ count: 2 });

    const result = await cleanupPublishedOutboxEvents({
      now,
      retentionHours: 168,
      batchSize: 100
    });

    expect(prisma.notificationOutboxEvent.findMany).toHaveBeenCalledWith({
      where: {
        status: 'PUBLISHED',
        publishedAt: {
          lt: cutoff
        }
      },
      orderBy: {
        publishedAt: 'asc'
      },
      take: 100,
      select: {
        id: true
      }
    });
    expect(prisma.notificationOutboxEvent.deleteMany).toHaveBeenCalledWith({
      where: {
        id: {
          in: ['event-1', 'event-2']
        },
        status: 'PUBLISHED',
        publishedAt: {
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

  it('does not delete failed or recent events when no published event is expired', async () => {
    prisma.notificationOutboxEvent.findMany.mockResolvedValue([]);

    const result = await cleanupPublishedOutboxEvents({
      now: new Date('2026-07-21T08:00:00.000Z'),
      retentionHours: 168,
      batchSize: 100
    });

    expect(prisma.notificationOutboxEvent.deleteMany).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      scanned: 0,
      deleted: 0
    });
  });

  it('rejects invalid cleanup options before querying', async () => {
    await expect(
      cleanupPublishedOutboxEvents({
        retentionHours: 0,
        batchSize: 0
      })
    ).rejects.toThrow('retentionHours must be a positive number');

    expect(prisma.notificationOutboxEvent.findMany).not.toHaveBeenCalled();
  });
});
