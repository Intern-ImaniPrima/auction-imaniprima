import { describe, expect, it } from '@jest/globals';
import { orderCompletionReadiness } from './order-completion-readiness';

describe('orderCompletionReadiness', () => {
  const baseInput = {
    status: 'CONFIRMED' as const,
    vendorId: 'seller-1',
    currentUserId: 'seller-1',
    isAdmin: false,
    now: new Date('2026-08-11T08:00:00.000Z'),
  };

  it('blocks a seller until the scheduled service end', () => {
    const result = orderCompletionReadiness({
      ...baseInput,
      scheduledEndAt: '2026-08-11T10:00:00.000Z',
    });

    expect(result.allowed).toBe(false);
    expect(result.blockReason).toBe('SCHEDULE');
    expect(result.allowedAt?.toISOString()).toBe('2026-08-11T10:00:00.000Z');
  });

  it('allows a seller at the scheduled end boundary', () => {
    expect(
      orderCompletionReadiness({
        ...baseInput,
        scheduledEndAt: '2026-08-11T08:00:00.000Z',
      }).allowed,
    ).toBe(true);
  });

  it('allows an admin to complete a confirmed order early', () => {
    expect(
      orderCompletionReadiness({
        ...baseInput,
        currentUserId: 'admin-1',
        isAdmin: true,
        scheduledEndAt: '2099-08-11T08:00:00.000Z',
      }).allowed,
    ).toBe(true);
  });

  it('blocks admin before the start, but allows the exact start boundary', () => {
    const admin = {
      ...baseInput,
      isAdmin: true,
      currentUserId: 'admin-1',
      scheduledEndAt: '2099-08-11T08:00:00Z',
    };
    expect(
      orderCompletionReadiness({ ...admin, scheduledStartAt: '2026-08-11T09:00:00Z' }),
    ).toMatchObject({ allowed: false, blockReason: 'SCHEDULE' });
    expect(
      orderCompletionReadiness({ ...admin, scheduledStartAt: '2026-08-11T08:00:00Z' }).allowed,
    ).toBe(true);
  });

  it('blocks unrelated users and non-confirmed orders', () => {
    expect(orderCompletionReadiness({ ...baseInput, currentUserId: 'buyer-1' }).blockReason).toBe(
      'ROLE',
    );
    expect(orderCompletionReadiness({ ...baseInput, status: 'PENDING_PAYMENT' }).blockReason).toBe(
      'STATUS',
    );
  });
});
