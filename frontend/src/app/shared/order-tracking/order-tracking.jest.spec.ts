import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Observable, of, throwError } from 'rxjs';

import { OrderTracking, TrackingApiService } from '../../core/tracking-api.service';
import { OrderTrackingPanel } from './order-tracking';

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

function tracking(
  state: OrderTracking['state'],
  items: OrderTracking['items'] = [],
): OrderTracking {
  return {
    state,
    items,
    meta: { page: 1, limit: 50, total: items.length, totalPages: items.length ? 1 : 0 },
    pollAfterSeconds: 5,
    source: 'SIMULATED',
    isLiveGps: false,
  };
}

const UNIT: OrderTracking['items'][number] = {
  id: 'unit-1',
  assetId: 'asset-1',
  label: 'Truk CDD 01',
  source: 'SIMULATED',
  isLiveGps: false,
  simulationState: 'RUNNING',
  precision: 'EXACT_SIMULATION',
  position: { longitude: 117.15, latitude: -0.5, generatedAt: '2026-10-31T03:04:05.000Z' },
};

describe('OrderTrackingPanel', () => {
  let forOrder: jest.Mock<(type: string, id: string) => Observable<OrderTracking>>;

  beforeAll(() => {
    Object.assign(globalThis, { ResizeObserver: globalThis.ResizeObserver ?? ResizeObserverStub });
  });

  beforeEach(() => {
    jest.useFakeTimers();
    forOrder = jest.fn<(type: string, id: string) => Observable<OrderTracking>>();
    TestBed.configureTestingModule({
      imports: [OrderTrackingPanel],
      providers: [provideRouter([]), { provide: TrackingApiService, useValue: { forOrder } }],
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    jest.useRealTimers();
  });

  function render(sellerView = false) {
    const fixture = TestBed.createComponent(OrderTrackingPanel);
    fixture.componentRef.setInput('targetType', 'RENTAL_ORDER');
    fixture.componentRef.setInput('targetId', 'rental-1');
    fixture.componentRef.setInput('bookingStartAt', '2026-11-06T01:00:00.000Z');
    fixture.componentRef.setInput('sellerView', sellerView);
    fixture.detectChanges();
    // The first request goes out on the next timer tick.
    jest.advanceTimersByTime(0);
    fixture.detectChanges();
    return fixture;
  }

  const text = (fixture: ReturnType<typeof render>) =>
    (fixture.nativeElement.textContent as string).replace(/\s+/g, ' ');

  it('lists the units of an active order and labels the position as a simulation', () => {
    forOrder.mockReturnValue(of(tracking('ACTIVE', [UNIT])));
    const fixture = render();

    expect(forOrder).toHaveBeenCalledWith('RENTAL_ORDER', 'rental-1');
    expect(text(fixture)).toContain('Simulasi, bukan GPS');
    expect(text(fixture)).toContain('Truk CDD 01');
    expect(text(fixture)).toContain('dihitung server pukul 10.04.05 WIB');
    expect(fixture.nativeElement.querySelector('app-tracking-map')).not.toBeNull();
  });

  it('shows no map before the rental starts and tells the Seller where to assign units', () => {
    forOrder.mockReturnValue(of(tracking('SCHEDULED')));
    const fixture = render(true);

    expect(fixture.nativeElement.querySelector('app-tracking-map')).toBeNull();
    expect(text(fixture)).toContain('mulai 6 Nov 2026, 08.00 WIB');
    expect(fixture.nativeElement.querySelector('a[href="/tracking"]')).not.toBeNull();
  });

  it('keeps the last position after a failed refresh and offers a retry', () => {
    forOrder
      .mockReturnValueOnce(of(tracking('ACTIVE', [UNIT])))
      .mockReturnValue(throwError(() => new Error('offline')));
    const fixture = render();

    jest.advanceTimersByTime(5000);
    fixture.detectChanges();

    expect(fixture.componentInstance.points()[0]).toMatchObject({ longitude: 117.15 });
    expect(text(fixture)).toContain('Pembaruan posisi gagal; peta menampilkan posisi terakhir.');
  });

  it('stops polling once the order has ended', () => {
    forOrder.mockReturnValue(of(tracking('ENDED')));
    const fixture = render();

    jest.advanceTimersByTime(30000);
    expect(forOrder).toHaveBeenCalledTimes(1);
    expect(text(fixture)).toContain('Masa sewa sudah berakhir');
  });
});
