jest.mock('../../../config/prisma', () => ({
  auction: {
    findMany: jest.fn()
  }
}));

jest.mock('../auction.service', () => ({
  close: jest.fn()
}));

jest.mock('../../audit-logs/audit-log.service', () => ({
  createSafely: jest.fn()
}));

const prisma = require('../../../config/prisma');
const { AUCTION_STATUSES, AUCTION_TYPES } = require('../../../constants/auctions');
const auditLogService = require('../../audit-logs/audit-log.service');
const auctionService = require('../auction.service');
const { closeExpiredAuctions } = require('../auction-scheduler.service');

describe('Auction scheduler service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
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
