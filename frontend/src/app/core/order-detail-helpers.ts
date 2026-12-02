export type OrderStepState = 'complete' | 'active' | 'upcoming';

export function resolveOrderStepState<TStep extends string>(
  step: TStep,
  status: string | undefined,
  stepIndex: Record<TStep, number>,
  options: {
    confirmedStepIndex: number;
    pendingStepIndex: number;
    cancelledComplete?: (step: TStep) => boolean;
  },
): OrderStepState {
  if (status === 'COMPLETED') return 'complete';
  if (status === 'CANCELLED') {
    return options.cancelledComplete?.(step) ? 'complete' : 'upcoming';
  }

  const activeIndex =
    status === 'CONFIRMED' ? options.confirmedStepIndex : options.pendingStepIndex;
  if (stepIndex[step] < activeIndex) return 'complete';
  if (stepIndex[step] === activeIndex) return 'active';
  return 'upcoming';
}

export function validateReadinessAcknowledgement(options: {
  hasOrder: boolean;
  trackingMode?: string | null;
  trackingUnitIds: string[] | null;
  status?: string | null;
  isSeller: boolean;
  sellerAcknowledgedAt?: string | null;
  busy: boolean;
  note: string;
}): { canSubmit: boolean; error: string | null } {
  if (options.trackingMode === 'SIMULATED' && !options.trackingUnitIds) {
    return { canSubmit: false, error: 'Pilih kendaraan sesuai jumlah pesanan terlebih dahulu.' };
  }
  if (
    !options.hasOrder ||
    !options.isSeller ||
    options.status !== 'CONFIRMED' ||
    Boolean(options.sellerAcknowledgedAt) ||
    options.busy
  ) {
    return { canSubmit: false, error: null };
  }
  if (options.note.trim().length > 500) {
    return { canSubmit: false, error: 'Catatan kesiapan maksimal 500 karakter.' };
  }
  return { canSubmit: true, error: null };
}
