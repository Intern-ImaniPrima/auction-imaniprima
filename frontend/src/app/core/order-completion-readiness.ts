import type { OrderStatus } from './models';

export type OrderCompletionBlockReason = 'STATUS' | 'ROLE' | 'SCHEDULE';

export interface OrderCompletionReadinessInput {
  status: OrderStatus;
  vendorId: string;
  currentUserId: string;
  isAdmin: boolean;
  scheduledEndAt?: string | Date | null;
  now?: Date;
}

export interface OrderCompletionReadiness {
  allowed: boolean;
  blockReason: OrderCompletionBlockReason | null;
  allowedAt: Date | null;
}

function parseScheduledEnd(value?: string | Date | null): Date | null {
  if (!value) return null;
  const endAt = new Date(value instanceof Date ? value.getTime() : value);
  return Number.isNaN(endAt.getTime()) ? null : endAt;
}

export function orderCompletionReadiness(
  input: OrderCompletionReadinessInput,
): OrderCompletionReadiness {
  const allowedAt = parseScheduledEnd(input.scheduledEndAt);

  if (input.status !== 'CONFIRMED') {
    return { allowed: false, blockReason: 'STATUS', allowedAt };
  }

  if (input.isAdmin) {
    return { allowed: true, blockReason: null, allowedAt };
  }

  if (input.vendorId !== input.currentUserId) {
    return { allowed: false, blockReason: 'ROLE', allowedAt };
  }

  if (allowedAt && (input.now || new Date()).getTime() < allowedAt.getTime()) {
    return { allowed: false, blockReason: 'SCHEDULE', allowedAt };
  }

  return { allowed: true, blockReason: null, allowedAt };
}
