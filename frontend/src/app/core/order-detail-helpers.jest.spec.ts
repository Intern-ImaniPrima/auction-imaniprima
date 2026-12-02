import { describe, expect, it } from '@jest/globals';
import { resolveOrderStepState, validateReadinessAcknowledgement } from './order-detail-helpers';

type DemoStep = 'BOOKED' | 'PAID' | 'FULFILLMENT' | 'DONE';

describe('order-detail-helpers', () => {
  it('resolves step states across order lifecycles', () => {
    const index: Record<DemoStep, number> = { BOOKED: 0, PAID: 1, FULFILLMENT: 2, DONE: 3 };
    expect(
      resolveOrderStepState<DemoStep>('FULFILLMENT', 'CONFIRMED', index, {
        confirmedStepIndex: 2,
        pendingStepIndex: 1,
      }),
    ).toBe('active');
    expect(
      resolveOrderStepState<DemoStep>('PAID', 'CONFIRMED', index, {
        confirmedStepIndex: 2,
        pendingStepIndex: 1,
      }),
    ).toBe('complete');
    expect(
      resolveOrderStepState<DemoStep>('PAID', 'CANCELLED', index, {
        confirmedStepIndex: 2,
        pendingStepIndex: 1,
        cancelledComplete: (step) => step === 'BOOKED',
      }),
    ).toBe('upcoming');
  });

  it('validates simulated tracking unit selection and readiness note length', () => {
    expect(
      validateReadinessAcknowledgement({
        hasOrder: true,
        trackingMode: 'SIMULATED',
        trackingUnitIds: null,
        status: 'CONFIRMED',
        isSeller: true,
        sellerAcknowledgedAt: null,
        busy: false,
        note: '',
      }),
    ).toEqual({
      canSubmit: false,
      error: 'Pilih kendaraan sesuai jumlah pesanan terlebih dahulu.',
    });

    expect(
      validateReadinessAcknowledgement({
        hasOrder: true,
        trackingMode: 'NONE',
        trackingUnitIds: null,
        status: 'CONFIRMED',
        isSeller: true,
        sellerAcknowledgedAt: null,
        busy: false,
        note: 'x'.repeat(501),
      }),
    ).toEqual({
      canSubmit: false,
      error: 'Catatan kesiapan maksimal 500 karakter.',
    });

    expect(
      validateReadinessAcknowledgement({
        hasOrder: true,
        trackingMode: 'SIMULATED',
        trackingUnitIds: ['unit-1'],
        status: 'CONFIRMED',
        isSeller: true,
        sellerAcknowledgedAt: null,
        busy: false,
        note: 'Siap',
      }),
    ).toEqual({ canSubmit: true, error: null });
  });
});
