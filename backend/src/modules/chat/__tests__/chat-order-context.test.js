const { randomUUID } = require('node:crypto');
const schema = require('../chat.validation');
const service = require('../chat.service');

describe('Chat order context', () => {
  const base = { clientMessageId: randomUUID(), body: 'Halo, soal pesanan ini' };
  const conversation = { buyerId: 'buyer-1', sellerId: 'seller-1' };

  it('accepts one order reference and rejects unknown types or extra fields', () => {
    const order = { type: 'RENTAL_ORDER', id: randomUUID() };
    expect(schema.messageBody.parse({ ...base, order }).order).toEqual(order);
    expect(schema.messageBody.safeParse({ ...base, order: { ...order, type: 'WALLET' } }).success).toBe(
      false
    );
    expect(schema.messageBody.safeParse({ ...base, order: { ...order, buyerId: 'x' } }).success).toBe(false);
  });

  it('refuses a listing and an order on the same message', () => {
    const result = schema.messageBody.safeParse({
      ...base,
      listingId: randomUUID(),
      order: { type: 'AUCTION_ORDER', id: randomUUID() }
    });
    expect(result.success).toBe(false);
  });

  it('labels a rental order with its listing and only finds orders of these two parties', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'rental-1', asset: { name: 'Truk CDD Box' } });
    const tx = { rentalOrder: { findFirst }, order: { findFirst: jest.fn() } };
    await expect(
      service.resolveOrderContext(tx, conversation, { type: 'RENTAL_ORDER', id: 'rental-1' })
    ).resolves.toEqual({ type: 'RENTAL_ORDER', id: 'rental-1', label: 'Truk CDD Box' });
    expect(findFirst.mock.calls[0][0].where).toEqual({
      id: 'rental-1',
      buyerId: 'buyer-1',
      vendorId: 'seller-1'
    });
  });

  it('labels a reverse-auction order with the auction title', async () => {
    const tx = {
      rentalOrder: { findFirst: jest.fn() },
      order: {
        findFirst: jest.fn().mockResolvedValue({ id: 'order-1', auction: { title: 'Distribusi kontrak' } })
      }
    };
    await expect(
      service.resolveOrderContext(tx, conversation, { type: 'AUCTION_ORDER', id: 'order-1' })
    ).resolves.toEqual({ type: 'AUCTION_ORDER', id: 'order-1', label: 'Distribusi kontrak' });
  });

  it('rejects an order of other parties without revealing it', async () => {
    const tx = {
      rentalOrder: { findFirst: jest.fn().mockResolvedValue(null) },
      order: { findFirst: jest.fn() }
    };
    await expect(
      service.resolveOrderContext(tx, conversation, { type: 'RENTAL_ORDER', id: 'someone-else' })
    ).rejects.toMatchObject({ statusCode: 400, message: 'Pesanan tidak terkait dengan percakapan ini.' });
  });

  it('searches chat list only against the peer name and recovers from concurrent P2002 start', async () => {
    const prisma = require('../../../config/prisma');
    const findManySpy = jest.spyOn(prisma.chatConversation, 'findMany').mockResolvedValue([]);
    const countSpy = jest.spyOn(prisma.chatConversation, 'count').mockResolvedValue(0);
    const msgCountSpy = jest.spyOn(prisma.chatMessage, 'count').mockResolvedValue(0);

    await service.list({ userId: 'buyer-1', roles: ['BUYER'] }, { q: 'PT Nusantara', page: 1 });

    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: [
            {
              OR: [
                {
                  buyerId: 'buyer-1',
                  seller: { name: { contains: 'PT Nusantara', mode: 'insensitive' } }
                },
                {
                  sellerId: 'buyer-1',
                  buyer: { name: { contains: 'PT Nusantara', mode: 'insensitive' } }
                }
              ]
            }
          ]
        })
      })
    );

    const p2002 = Object.assign(new Error('Unique violation'), { code: 'P2002' });
    const txSpy = jest.spyOn(prisma, '$transaction').mockRejectedValueOnce(p2002);
    const findFirstSpy = jest.spyOn(prisma.chatConversation, 'findFirst').mockResolvedValueOnce({
      id: 'conv-1',
      buyerId: 'buyer-1',
      sellerId: 'seller-1',
      buyer: {
        id: 'buyer-1',
        name: 'Buyer',
        verificationStatus: 'VERIFIED',
        roles: [{ role: { name: 'BUYER' } }]
      },
      seller: {
        id: 'seller-1',
        name: 'Seller',
        verificationStatus: 'VERIFIED',
        roles: [{ role: { name: 'VENDOR' } }]
      },
      lastMessageAt: new Date()
    });

    const conv = await service.start({ userId: 'buyer-1', roles: ['BUYER'] }, { memberId: 'seller-1' });
    expect(conv.id).toBe('conv-1');

    findManySpy.mockRestore();
    countSpy.mockRestore();
    msgCountSpy.mockRestore();
    txSpy.mockRestore();
    findFirstSpy.mockRestore();
  });
});
