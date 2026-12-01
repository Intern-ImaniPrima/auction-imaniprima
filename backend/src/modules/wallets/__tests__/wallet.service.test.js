jest.mock('../../../config/prisma', () => ({
  $queryRaw: jest.fn(),
  rentalOrder: { aggregate: jest.fn() },
  order: { aggregate: jest.fn() },
  $transaction: jest.fn(),
  wallet: {
    create: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    upsert: jest.fn()
  },
  notification: {
    create: jest.fn()
  },
  walletTransaction: {
    count: jest.fn(),
    create: jest.fn(),
    findMany: jest.fn()
  }
}));

jest.mock('../../marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn()
}));

jest.mock('../../idempotency/idempotency.service', () => ({
  execute: jest.fn()
}));

const prisma = require('../../../config/prisma');
const { WALLET_TRANSACTION_STATUSES, WALLET_TRANSACTION_TYPES } = require('../../../constants/wallets');
const ROLES = require('../../../constants/roles');
const { IDEMPOTENCY_OPERATIONS } = require('../../../constants/idempotency');
const idempotencyService = require('../../idempotency/idempotency.service');
const marketplaceConfigService = require('../../marketplace-config/marketplace-config.service');
const walletService = require('../wallet.service');
const { MAX_MONEY } = require('../../../utils/money');

const userId = '11111111-1111-4111-8111-111111111111';
const walletId = '22222222-2222-4222-8222-222222222222';
const transactionId = '33333333-3333-4333-8333-333333333333';
const idempotencyKey = '44444444-4444-4444-8444-444444444444';

const auth = {
  userId,
  roles: [ROLES.BUYER]
};

function createWallet(overrides = {}) {
  return {
    id: walletId,
    userId,
    balance: 100000,
    currency: 'IDR',
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    ...overrides
  };
}

function createWalletTransaction(overrides = {}) {
  return {
    id: transactionId,
    walletId,
    userId,
    paymentId: null,
    type: WALLET_TRANSACTION_TYPES.TOP_UP,
    status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
    amount: 100000,
    currency: 'IDR',
    balanceBefore: 0,
    balanceAfter: 100000,
    description: 'Initial top up',
    referenceType: WALLET_TRANSACTION_TYPES.TOP_UP,
    referenceId: null,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    ...overrides
  };
}

describe('Wallet service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.rentalOrder.aggregate.mockResolvedValue({ _sum: { priceAmount: 0, depositAmount: 0 } });
    prisma.order.aggregate.mockResolvedValue({ _sum: { amount: 0, depositAmount: 0 } });
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      defaultCurrency: 'IDR'
    });
    idempotencyService.execute.mockImplementation(async ({ handler }) => ({
      data: await handler(prisma),
      replayed: false
    }));
    prisma.$transaction.mockImplementation(async (input) =>
      typeof input === 'function' ? input(prisma) : Promise.all(input)
    );
  });

  it('creates empty wallet when user has no wallet yet', async () => {
    prisma.wallet.upsert.mockResolvedValue(
      createWallet({
        balance: 0
      })
    );

    const result = await walletService.getMine(auth);

    expect(prisma.wallet.upsert).toHaveBeenCalledWith({
      where: {
        userId
      },
      update: {},
      create: {
        userId,
        balance: 0,
        currency: 'IDR'
      }
    });
    expect(result.balance).toBe(0);
  });

  it('creates a new wallet using the configured marketplace currency', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      defaultCurrency: 'USD'
    });
    prisma.wallet.upsert.mockResolvedValue(
      createWallet({
        balance: 0,
        currency: 'USD'
      })
    );

    const result = await walletService.getMine(auth);

    expect(prisma.wallet.upsert).toHaveBeenCalledWith({
      where: {
        userId
      },
      update: {},
      create: {
        userId,
        balance: 0,
        currency: 'USD'
      }
    });
    expect(result.currency).toBe('USD');
  });

  it('tops up wallet and records wallet transaction', async () => {
    prisma.wallet.upsert.mockResolvedValue(
      createWallet({
        balance: 25000
      })
    );
    prisma.wallet.update.mockResolvedValue(
      createWallet({
        balance: 125000
      })
    );
    prisma.walletTransaction.create.mockResolvedValue(createWalletTransaction());
    prisma.notification.create.mockResolvedValue({});

    const payload = {
      amount: 100000,
      currency: 'IDR',
      description: 'Initial top up'
    };
    const result = await walletService.topUp(auth, payload, idempotencyKey);

    expect(idempotencyService.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        userId,
        operation: IDEMPOTENCY_OPERATIONS.WALLET_TOP_UP,
        key: idempotencyKey,
        payload,
        handler: expect.any(Function)
      })
    );

    expect(prisma.wallet.update).toHaveBeenCalledWith({
      where: {
        id: walletId,
        balance: { lte: 999999899999.99 }
      },
      data: {
        balance: {
          increment: 100000
        }
      }
    });
    expect(prisma.walletTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        walletId,
        userId,
        type: WALLET_TRANSACTION_TYPES.TOP_UP,
        status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
        amount: 100000,
        currency: 'IDR',
        balanceBefore: 25000,
        balanceAfter: 125000
      })
    });
    expect(result.data.balance).toBe(125000);
    expect(result.replayed).toBe(false);
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId,
        type: 'WALLET_TOP_UP',
        referenceType: WALLET_TRANSACTION_TYPES.TOP_UP
      })
    });
  });

  it('rejects top up in a currency outside the marketplace configuration', async () => {
    await expect(
      walletService.topUp(
        auth,
        {
          amount: 100000,
          currency: 'USD'
        },
        idempotencyKey
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Currency must match marketplace default currency IDR'
    });

    expect(prisma.wallet.upsert).not.toHaveBeenCalled();
    expect(prisma.wallet.update).not.toHaveBeenCalled();
  });

  it('reserves room for wallet-funded rent and deposits from both booking flows', async () => {
    prisma.wallet.upsert.mockResolvedValue(createWallet());
    prisma.wallet.update.mockResolvedValue(createWallet({ balance: 100100 }));
    prisma.rentalOrder.aggregate.mockResolvedValue({ _sum: { priceAmount: 1200, depositAmount: 300 } });
    prisma.order.aggregate.mockResolvedValue({ _sum: { amount: 2000, depositAmount: 500 } });
    await walletService.topUp(auth, { amount: 100, currency: 'IDR' }, idempotencyKey);
    expect(prisma.wallet.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: walletId, balance: { lte: MAX_MONEY - 4100 } }
      })
    );
    expect(prisma.rentalOrder.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          buyerId: userId,
          status: 'CONFIRMED',
          payment: { is: { walletId, simulationMode: 'WALLET', status: 'SUCCEEDED' } }
        }
      })
    );
    expect(prisma.$queryRaw).toHaveBeenCalled();
  });

  it('rejects top-ups with no refund headroom before any credit or ledger is written', async () => {
    prisma.wallet.upsert.mockResolvedValue(createWallet());
    prisma.rentalOrder.aggregate.mockResolvedValue({ _sum: { priceAmount: MAX_MONEY, depositAmount: 0 } });
    await expect(
      walletService.topUp(auth, { amount: 1, currency: 'IDR' }, idempotencyKey)
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(prisma.wallet.update).not.toHaveBeenCalled();
    expect(prisma.walletTransaction.create).not.toHaveBeenCalled();
  });

  it('returns an idempotency replay without mutating wallet state again', async () => {
    idempotencyService.execute.mockResolvedValue({
      data: createWallet({
        balance: 125000
      }),
      replayed: true
    });

    const result = await walletService.topUp(
      auth,
      {
        amount: 100000,
        currency: 'IDR'
      },
      idempotencyKey
    );

    expect(result.replayed).toBe(true);
    expect(prisma.wallet.update).not.toHaveBeenCalled();
    expect(prisma.walletTransaction.create).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('lists wallet transactions for current wallet', async () => {
    prisma.wallet.upsert.mockResolvedValue(createWallet());
    prisma.walletTransaction.count.mockResolvedValue(1);
    prisma.walletTransaction.findMany.mockResolvedValue([createWalletTransaction()]);

    const result = await walletService.listTransactions(auth, {
      type: WALLET_TRANSACTION_TYPES.TOP_UP,
      page: 1,
      limit: 20
    });

    expect(prisma.walletTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          walletId,
          type: WALLET_TRANSACTION_TYPES.TOP_UP
        }
      })
    );
    expect(result.items).toHaveLength(1);
  });

  it('lists all wallet transactions for admin operations', async () => {
    prisma.walletTransaction.count.mockResolvedValue(1);
    prisma.walletTransaction.findMany.mockResolvedValue([
      createWalletTransaction({
        user: {
          id: userId,
          name: 'Buyer User',
          email: 'buyer@example.com',
          verificationStatus: 'VERIFIED'
        }
      })
    ]);

    const result = await walletService.listAllTransactions({
      userId,
      type: WALLET_TRANSACTION_TYPES.TOP_UP,
      page: 1,
      limit: 20
    });

    expect(prisma.walletTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId,
          type: WALLET_TRANSACTION_TYPES.TOP_UP
        },
        include: expect.objectContaining({
          user: expect.any(Object)
        })
      })
    );
    expect(result.items[0].user.email).toBe('buyer@example.com');
  });
});
