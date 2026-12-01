jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  $queryRaw: jest.fn().mockResolvedValue([]),
  order: { findUnique: jest.fn() },
  orderChangeRequest: { findUnique: jest.fn(), update: jest.fn() }
}));
const prisma = require('../../../config/prisma');
const changes = require('../order-change.service');

describe('Reverse schedule change lifecycle guards', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation((operation) => operation(prisma));
    prisma.order.findUnique.mockResolvedValue({
      id: 'order',
      assetId: 'asset',
      availabilityId: 'hold',
      buyerId: 'buyer',
      vendorId: 'seller',
      orderType: 'REVERSE_AUCTION',
      status: 'COMPLETED'
    });
    prisma.orderChangeRequest.findUnique.mockResolvedValue({
      id: 'request',
      orderId: 'order',
      status: 'PENDING',
      proposedById: 'buyer'
    });
  });

  it('returns a domain conflict for a legacy order without a schedule reference', async () => {
    prisma.order.findUnique.mockResolvedValue({
      id: 'order',
      assetId: 'asset',
      availabilityId: null,
      buyerId: 'buyer',
      vendorId: 'seller',
      orderType: 'REVERSE_AUCTION',
      status: 'CONFIRMED'
    });
    await expect(
      changes.propose(
        'order',
        { userId: 'buyer' },
        { startAt: new Date('2099-01-01'), endAt: new Date('2099-01-02') }
      )
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each(['reject', 'withdraw'])(
    'does not %s a pending historical proposal after completion',
    async (action) => {
      const userId = action === 'withdraw' ? 'buyer' : 'seller';
      await expect(changes[action]('order', 'request', { userId })).rejects.toMatchObject({
        statusCode: 409
      });
      expect(prisma.orderChangeRequest.update).not.toHaveBeenCalled();
    }
  );
});
