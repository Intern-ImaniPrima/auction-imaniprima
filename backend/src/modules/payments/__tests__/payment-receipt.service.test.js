const {
  RECEIPT_DISCLAIMER,
  buildReceiptNumber,
  createPaymentReceipt
} = require('../payment-receipt.service');
const {
  PAYMENT_SIMULATION_MODES,
  PAYMENT_STATUSES,
  PAYMENT_TARGET_TYPES
} = require('../../../constants/payments');

const paymentId = '55555555-5555-4555-8555-555555555555';
const orderId = '33333333-3333-4333-8333-333333333333';
const paidAt = new Date('2026-07-29T08:15:30.000Z');

function createTarget() {
  return {
    targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
    orderId,
    rentalOrderId: null,
    confirmedStatus: 'CONFIRMED',
    entity: {
      orderType: 'REVERSE_AUCTION',
      notes: 'Gunakan akses loading dock timur',
      createdAt: new Date('2026-07-28T07:00:00.000Z'),
      specificationSnapshot: {
        version: 1,
        request: {
          title: 'Sewa ruang rapat untuk town hall',
          attributes: []
        },
        listing: {
          name: 'Auditorium Merdeka',
          attributes: []
        },
        availability: null
      }
    }
  };
}

describe('Payment receipt service', () => {
  it('builds a stable human-readable receipt number', () => {
    expect(buildReceiptNumber(paymentId, paidAt)).toBe('SIM-20260729-555555555555');
  });

  it('captures an immutable receipt-shaped snapshot without wallet balance data', () => {
    const target = createTarget();
    const result = createPaymentReceipt({
      paymentId,
      target,
      buyer: {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Buyer User',
        email: 'buyer@example.com'
      },
      seller: {
        id: '88888888-8888-4888-8888-888888888888',
        name: 'Seller User',
        email: 'seller@example.com'
      },
      simulationMode: PAYMENT_SIMULATION_MODES.WALLET,
      amount: 150000,
      currency: 'IDR',
      paidAt
    });

    expect(result.receiptNumber).toBe('SIM-20260729-555555555555');
    expect(result.receiptSnapshot).toEqual(
      expect.objectContaining({
        version: 1,
        receiptNumber: result.receiptNumber,
        issuedAt: paidAt.toISOString(),
        payment: expect.objectContaining({
          id: paymentId,
          status: PAYMENT_STATUSES.SUCCEEDED,
          simulationMode: PAYMENT_SIMULATION_MODES.WALLET,
          amount: 150000,
          currency: 'IDR'
        }),
        transaction: expect.objectContaining({
          targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
          targetId: orderId,
          orderType: 'REVERSE_AUCTION',
          title: 'Sewa ruang rapat untuk town hall',
          specificationSnapshot: target.entity.specificationSnapshot
        }),
        disclaimer: RECEIPT_DISCLAIMER
      })
    );
    expect(JSON.stringify(result.receiptSnapshot)).not.toMatch(/"walletId"|"balance"/i);

    target.entity.specificationSnapshot.request.title = 'Judul berubah';
    expect(result.receiptSnapshot.transaction.specificationSnapshot.request.title).toBe(
      'Sewa ruang rapat untuk town hall'
    );
  });
});
