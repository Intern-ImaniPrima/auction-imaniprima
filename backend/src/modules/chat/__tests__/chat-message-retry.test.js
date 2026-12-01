jest.mock('../../../config/prisma', () => ({ $transaction: jest.fn() }));
jest.mock('../../../realtime/socket', () => ({ emitChatChanged: jest.fn() }));
const prisma = require('../../../config/prisma');
const service = require('../chat.service');

describe('Chat retry context identity', () => {
  const previous = {
    id: 'message-1',
    body: 'Soal pesanan ini',
    listingId: null,
    orderId: 'order-1',
    orderType: 'RENTAL_ORDER'
  };
  let tx;
  beforeEach(() => {
    jest.clearAllMocks();
    tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      chatConversation: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'conversation-1', buyerId: 'buyer-1', sellerId: 'seller-1' })
      },
      chatMessage: { findUnique: jest.fn().mockResolvedValue(previous), create: jest.fn() }
    };
    prisma.$transaction.mockImplementation((callback) => callback(tx));
  });
  it('returns the same message for the same typed context without creating another', async () => {
    await expect(
      service.send({ userId: 'buyer-1' }, 'conversation-1', {
        body: previous.body,
        clientMessageId: 'retry-1',
        order: { type: 'RENTAL_ORDER', id: 'order-1' }
      })
    ).resolves.toMatchObject({ id: previous.id });
    expect(tx.chatMessage.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), { maxWait: 10000 });
  });
  it('rejects reuse of an idempotent message key with another order type, even if UUIDs match', async () => {
    await expect(
      service.send({ userId: 'buyer-1' }, 'conversation-1', {
        body: previous.body,
        clientMessageId: 'retry-1',
        order: { type: 'AUCTION_ORDER', id: 'order-1' }
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(tx.chatMessage.create).not.toHaveBeenCalled();
  });
});
