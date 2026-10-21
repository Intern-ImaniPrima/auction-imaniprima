jest.mock('../../../config/prisma', () => ({
  auction: {
    findMany: jest.fn(),
    updateMany: jest.fn()
  },
  $transaction: jest.fn()
}));

jest.mock('../auction.service', () => ({
  close: jest.fn()
}));

jest.mock('../../audit-logs/audit-log.service', () => ({
  createSafely: jest.fn(),
  create: jest.fn()
}));

const prisma = require('../../../config/prisma');
const { AUCTION_STATUSES, AUCTION_TYPES } = require('../../../constants/auctions');
const auditLogService = require('../../audit-logs/audit-log.service');
const auctionService = require('../auction.service');
const { closeExpiredAuctions, openScheduledReverseAuctions } = require('../auction-scheduler.service');

describe('Auction scheduler service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation((callback) => callback(prisma));
  });

  it('opens only scheduled reverse auctions inside the bidding window and audits in the transaction', async () => {
    const now = new Date('2030-01-01T10:00:00Z');
    prisma.auction.findMany.mockResolvedValue([{ id: 'reverse-1' }]);
    prisma.auction.updateMany.mockResolvedValue({ count: 1 });
    const result = await openScheduledReverseAuctions({ now, batchSize: 5 });
    const where = {
      auctionType: 'REVERSE',
      status: 'SCHEDULED',
      startAt: { lte: now },
      endAt: { gt: now }
    };
    expect(prisma.auction.findMany).toHaveBeenCalledWith(expect.objectContaining({ where, take: 5 }));
    expect(prisma.auction.updateMany).toHaveBeenCalledWith({
      where: { ...where, id: 'reverse-1' },
      data: { status: 'OPEN' }
    });
    expect(auditLogService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'AUCTION_AUTO_OPEN',
        entityId: 'reverse-1'
      }),
      prisma
    );
    expect(result).toEqual({ scanned: 1, opened: 1, failed: 0 });
    expect(auctionService.close).not.toHaveBeenCalled();
  });

  it('does not duplicate audit events when another worker or cancellation wins the transition', async () => {
    prisma.auction.findMany.mockResolvedValue([{ id: 'reverse-1' }]);
    prisma.auction.updateMany.mockResolvedValue({ count: 0 });
    expect(await openScheduledReverseAuctions()).toEqual({ scanned: 1, opened: 0, failed: 0 });
    expect(auditLogService.create).not.toHaveBeenCalled();
  });

  it('continues activation after a failed transactional transition', async () => {
    prisma.auction.findMany.mockResolvedValue([{ id: 'reverse-1' }, { id: 'reverse-2' }]);
    prisma.auction.updateMany
      .mockRejectedValueOnce(new Error('Database unavailable'))
      .mockResolvedValueOnce({ count: 1 });
    expect(await openScheduledReverseAuctions()).toEqual({ scanned: 2, opened: 1, failed: 1 });
    expect(auditLogService.createSafely).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'AUCTION_AUTO_OPEN_FAILED',
        entityId: 'reverse-1'
      })
    );
  });

  it('closes expired scheduled and open auctions', async () => {
    const now = new Date('2026-07-08T07:00:00.000Z');
    const expiredAuction = {
      id: '11111111-1111-4111-8111-111111111111'
    };

    prisma.auction.findMany.mockResolvedValue([expiredAuction]);
    auctionService.close.mockResolvedValue({
      id: expiredAuction.id,
      status: AUCTION_STATUSES.CLOSED
    });

    const result = await closeExpiredAuctions({ now, batchSize: 10 });

    expect(prisma.auction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          auctionType: AUCTION_TYPES.FORWARD,
          status: {
            in: [AUCTION_STATUSES.SCHEDULED, AUCTION_STATUSES.OPEN]
          },
          endAt: {
            lte: now
          }
        },
        take: 10
      })
    );
    expect(auctionService.close).toHaveBeenCalledWith(expiredAuction.id, {
      userId: null,
      roles: ['ADMIN']
    });
    expect(auditLogService.createSafely).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'AUCTION_AUTO_CLOSE',
        entityType: 'AUCTION',
        entityId: expiredAuction.id
      })
    );
    expect(result).toEqual({
      scanned: 1,
      closed: 1,
      failed: 0
    });
  });

  it('continues processing and audits failures when closing an auction fails', async () => {
    const expiredAuction = {
      id: '22222222-2222-4222-8222-222222222222'
    };
    const error = new Error('Auction cannot be closed from its current status');
    error.statusCode = 409;

    prisma.auction.findMany.mockResolvedValue([expiredAuction]);
    auctionService.close.mockRejectedValue(error);

    const result = await closeExpiredAuctions();

    expect(auditLogService.createSafely).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'AUCTION_AUTO_CLOSE_FAILED',
        entityId: expiredAuction.id,
        statusCode: 409
      })
    );
    expect(result).toEqual({
      scanned: 1,
      closed: 0,
      failed: 1
    });
  });
});
