jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  idempotencyRecord: {
    create: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn()
  }
}));

const prisma = require('../../../config/prisma');
const { IDEMPOTENCY_OPERATIONS } = require('../../../constants/idempotency');
const idempotencyService = require('../idempotency.service');

const userId = '11111111-1111-4111-8111-111111111111';
const recordId = '22222222-2222-4222-8222-222222222222';
const key = '33333333-3333-4333-8333-333333333333';

function executeOptions(overrides = {}) {
  return {
    userId,
    operation: IDEMPOTENCY_OPERATIONS.WALLET_TOP_UP,
    key,
    payload: {
      amount: 100000,
      currency: 'IDR'
    },
    handler: jest.fn().mockResolvedValue({
      id: 'wallet-1',
      updatedAt: new Date('2026-07-14T10:00:00.000Z')
    }),
    ...overrides
  };
}

describe('Idempotency service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(async (handler) => handler(prisma));
    prisma.idempotencyRecord.create.mockResolvedValue({
      id: recordId
    });
    prisma.idempotencyRecord.update.mockResolvedValue({});
  });

  it('stores the request hash and response in the same transaction', async () => {
    const options = executeOptions();

    const result = await idempotencyService.execute(options);

    expect(prisma.idempotencyRecord.create).toHaveBeenCalledWith({
      data: {
        userId,
        operation: IDEMPOTENCY_OPERATIONS.WALLET_TOP_UP,
        key,
        requestHash: idempotencyService.createRequestHash(options.payload)
      }
    });
    expect(options.handler).toHaveBeenCalledWith(prisma);
    expect(prisma.idempotencyRecord.update).toHaveBeenCalledWith({
      where: {
        id: recordId
      },
      data: {
        responseBody: {
          id: 'wallet-1',
          updatedAt: '2026-07-14T10:00:00.000Z'
        }
      }
    });
    expect(result).toEqual({
      data: {
        id: 'wallet-1',
        updatedAt: new Date('2026-07-14T10:00:00.000Z')
      },
      replayed: false
    });
  });

  it('replays the stored response without executing business logic again', async () => {
    const options = executeOptions();
    const requestHash = idempotencyService.createRequestHash(options.payload);
    prisma.$transaction.mockRejectedValue({
      code: 'P2002'
    });
    prisma.idempotencyRecord.findUnique.mockResolvedValue({
      requestHash,
      responseBody: {
        id: 'wallet-1',
        balance: 100000
      }
    });

    const result = await idempotencyService.execute(options);

    expect(options.handler).not.toHaveBeenCalled();
    expect(prisma.idempotencyRecord.findUnique).toHaveBeenCalledWith({
      where: {
        userId_operation_key: {
          userId,
          operation: IDEMPOTENCY_OPERATIONS.WALLET_TOP_UP,
          key
        }
      }
    });
    expect(result).toEqual({
      data: {
        id: 'wallet-1',
        balance: 100000
      },
      replayed: true
    });
  });

  it('rejects reuse of a key with a different payload', async () => {
    const options = executeOptions();
    prisma.$transaction.mockRejectedValue({
      code: 'P2002'
    });
    prisma.idempotencyRecord.findUnique.mockResolvedValue({
      requestHash: idempotencyService.createRequestHash({
        amount: 50000,
        currency: 'IDR'
      }),
      responseBody: {
        id: 'wallet-1'
      }
    });

    await expect(idempotencyService.execute(options)).rejects.toMatchObject({
      statusCode: 409,
      message: 'Idempotency key was already used with a different request'
    });

    expect(options.handler).not.toHaveBeenCalled();
  });

  it('does not mask an unrelated unique constraint error', async () => {
    const error = {
      code: 'P2002',
      meta: {
        target: ['order_id']
      }
    };
    prisma.$transaction.mockRejectedValue(error);
    prisma.idempotencyRecord.findUnique.mockResolvedValue(null);

    await expect(idempotencyService.execute(executeOptions())).rejects.toBe(error);
  });

  it('hashes equivalent objects consistently regardless of key order', () => {
    expect(
      idempotencyService.createRequestHash({
        targetId: 'order-1',
        targetType: 'AUCTION_ORDER'
      })
    ).toBe(
      idempotencyService.createRequestHash({
        targetType: 'AUCTION_ORDER',
        targetId: 'order-1'
      })
    );
  });
});
