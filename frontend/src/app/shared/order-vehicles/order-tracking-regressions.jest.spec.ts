import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { FinanceApiService } from '../../core/finance-api.service';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { OperationsApiService } from '../../core/operations-api.service';
import { RentalApiService } from '../../core/rental-api.service';
import { SessionService } from '../../core/session.service';
import { AssignedTrackingPage, TrackingApiService } from '../../core/tracking-api.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import { Order, RentalOrder } from '../../core/models';
import { AuctionOrderDetailPage } from '../../pages/auction-order-detail-page/auction-order-detail-page';
import { RentalOrderDetailPage } from '../../pages/rental-order-detail-page/rental-order-detail-page';
import { assignableOrders } from '../../pages/seller-tracking-page/seller-tracking-page';
import { OrderVehicles } from './order-vehicles';

afterEach(() => {
  TestBed.resetTestingModule();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

function renderVehicles(assigned: TrackingApiService['assigned'], canChange = true) {
  const api = {
    assigned: jest.fn(assigned),
    candidates: jest.fn(() => throwError(() => ({ status: 409 }))),
  };
  TestBed.configureTestingModule({
    imports: [OrderVehicles],
    providers: [provideRouter([]), { provide: TrackingApiService, useValue: api }],
  });
  const fixture = TestBed.createComponent(OrderVehicles);
  fixture.componentRef.setInput('targetType', 'RENTAL_ORDER');
  fixture.componentRef.setInput('targetId', 'order-1');
  fixture.componentRef.setInput('requiredQuantity', 1);
  fixture.componentRef.setInput('canChange', canChange);
  fixture.detectChanges();
  return { fixture, api };
}

describe('Regressions from the Claude tracking review', () => {
  it('names the assigned vehicle even when label ordering places it on candidate page two', () => {
    const first: AssignedTrackingPage = {
      requiredQuantity: 51,
      canChange: true,
      items: Array.from({ length: 50 }, (_, index) => ({
        id: `unit-${index + 1}`,
        label: `CDD ${index + 1}`,
      })),
      meta: { page: 1, limit: 50, total: 51, totalPages: 2 },
    };
    const second: AssignedTrackingPage = {
      requiredQuantity: 51,
      canChange: true,
      items: [{ id: 'unit-51', label: 'CDD 51' }],
      meta: { page: 2, limit: 50, total: 51, totalPages: 2 },
    };
    const { fixture, api } = renderVehicles((_type, _id, page) => of(page === 2 ? second : first));
    expect(fixture.nativeElement.querySelector('.vehicles').textContent).toContain('CDD 51');
    expect(api.assigned).toHaveBeenCalledTimes(2);
    expect(api.candidates).not.toHaveBeenCalled();
  });

  it('does not present a retryable loading failure for the normal ended-but-not-completed state', () => {
    // The historical read succeeds even though the eligibility endpoint still refuses changes.
    const { fixture, api } = renderVehicles(
      () =>
        of({
          requiredQuantity: 1,
          canChange: false,
          items: [{ id: 'unit-1', label: 'CDD 01' }],
          meta: { page: 1, limit: 50, total: 1, totalPages: 1 },
        }),
      false,
    );
    expect(fixture.nativeElement.textContent).not.toContain('Daftar kendaraan belum dapat dimuat.');
    expect(fixture.nativeElement.querySelector('.vehicles').textContent).toContain('CDD 01');
    expect(api.candidates).not.toHaveBeenCalled();
  });

  for (const type of ['RENTAL', 'AUCTION'] as const) {
    it(`closes the ${type} vehicle-change window when time passes without an order refresh`, async () => {
      jest.useFakeTimers({ now: new Date('2099-11-09T01:59:00Z') });
      const Component = type === 'RENTAL' ? RentalOrderDetailPage : AuctionOrderDetailPage;
      TestBed.configureTestingModule({
        imports: [Component],
        providers: [
          provideRouter([]),
          {
            provide: ActivatedRoute,
            useValue: {
              snapshot: { paramMap: { get: () => null }, queryParamMap: { get: () => null } },
            },
          },
          {
            provide: SessionService,
            useValue: { user: signal({ id: 'seller-1', roles: ['VENDOR'] }), mode: signal('api') },
          },
          {
            provide: NotificationRealtimeService,
            useValue: { connected: signal(true), latestNotification: signal(null) },
          },
          { provide: RentalApiService, useValue: {} },
          { provide: OperationsApiService, useValue: {} },
          { provide: FinanceApiService, useValue: {} },
          { provide: WorkspaceStoreService, useValue: {} },
        ],
      });
      TestBed.overrideComponent(Component, { set: { template: '', imports: [] } });
      await TestBed.compileComponents();
      const fixture = TestBed.createComponent<RentalOrderDetailPage | AuctionOrderDetailPage>(
        Component,
      );
      fixture.detectChanges();
      const order = {
        id: 'order-1',
        vendorId: 'seller-1',
        status: 'CONFIRMED',
        orderType: 'REVERSE_AUCTION',
        trackingMode: 'SIMULATED',
        bookingStartAt: '2099-11-09T02:00:00Z',
        bookingEndAt: '2099-11-09T05:00:00Z',
      };
      const component = fixture.componentInstance;
      if (component instanceof RentalOrderDetailPage)
        component.rental.set(order as unknown as RentalOrder);
      else component.order.set(order as Order);
      expect(component.canChangeVehicles()).toBe(true);
      jest.advanceTimersByTime(120_000);
      fixture.detectChanges();
      expect(component.canChangeVehicles()).toBe(false);
    });
  }

  it('uses the same last-eight order reference as the order detail header', () => {
    const result = assignableOrders(
      [
        {
          kind: 'RENTAL',
          rental: {
            id: 'aaaaaaaa-0000-0000-0000-123456789abc',
            assetId: 'truck',
            status: 'CONFIRMED',
            bookingStartAt: '2099-11-09T02:00:00Z',
            bookingEndAt: '2099-11-09T05:00:00Z',
          } as RentalOrder,
        },
      ],
      new Date('2099-11-09T01:00:00Z'),
    );
    expect(result[0].title).toContain('#56789ABC');
  });
});
