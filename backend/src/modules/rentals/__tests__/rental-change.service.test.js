jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  $queryRaw: jest.fn().mockResolvedValue([]),
  rentalOrder: { findUnique: jest.fn() },
  rentalChangeRequest: { findUnique: jest.fn(), update: jest.fn() },
  notification: { create: jest.fn() }
}));

const prisma = require('../../../config/prisma');
const rentalChangeService = require('../rental-change.service');

describe('Rental change service lifecycle guards (AUD-02)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation((fn) => fn(prisma));
  });

  it('rejects answering a pending change request once the rental is no longer CONFIRMED', async () => {
    prisma.rentalChangeRequest.findUnique.mockResolvedValue({
      id: 'req-1',
      rentalOrderId: 'rental-1',
      status: 'PENDING',
      proposedById: 'buyer-1'
    });
    prisma.rentalOrder.findUnique.mockResolvedValue({
      id: 'rental-1',
      buyerId: 'buyer-1',
      vendorId: 'seller-1',
      status: 'CANCELLED',
      asset: {}
    });

    await expect(
      rentalChangeService.reject('rental-1', 'req-1', { userId: 'seller-1', roles: ['VENDOR'] }, {})
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Pengajuan tidak dapat dijawab setelah pesanan ditutup.'
    });
    expect(prisma.rentalChangeRequest.update).not.toHaveBeenCalled();
  });
});
