import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { Asset, Order, RentalOrder } from '../../core/models';
import { OperationsApiService, OrderWorkspaceItem } from '../../core/operations-api.service';
import { SellerApiService } from '../../core/seller-api.service';
import { OwnedTrackingUnit, TrackingApiService } from '../../core/tracking-api.service';
import { SellerTrackingPage, assignableOrders } from './seller-tracking-page';

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

function rental(id: string, status: RentalOrder['status'], endAt: string): OrderWorkspaceItem {
  return {
    kind: 'RENTAL',
    rental: {
      id,
      assetId: 'truck',
      status,
      quantity: 2,
      bookingStartAt: '2026-11-01T01:00:00.000Z',
      bookingEndAt: endAt,
      asset: { name: 'Truk CDD Samarinda' },
    } as unknown as RentalOrder,
  };
}

describe('assignableOrders', () => {
  const now = new Date('2026-11-02T00:00:00.000Z');

  it('offers only paid orders that have not ended, for either order kind', () => {
    const auction: OrderWorkspaceItem = {
      kind: 'AUCTION',
      order: {
        id: 'abcdef12-reverse',
        assetId: 'truck',
        status: 'CONFIRMED',
        bookingStartAt: '2026-11-03T01:00:00.000Z',
        bookingEndAt: '2026-11-05T01:00:00.000Z',
      } as unknown as Order,
    };
    const result = assignableOrders(
      [
        rental('aaaaaaaa-paid', 'CONFIRMED', '2026-11-04T01:00:00.000Z'),
        rental('bbbbbbbb-unpaid', 'PENDING_PAYMENT', '2026-11-04T01:00:00.000Z'),
        rental('cccccccc-ended', 'CONFIRMED', '2026-11-01T23:00:00.000Z'),
        auction,
      ],
      now,
    );

    expect(result.map((order) => order.target)).toEqual([
      { targetType: 'RENTAL_ORDER', targetId: 'aaaaaaaa-paid' },
      { targetType: 'AUCTION_ORDER', targetId: 'abcdef12-reverse' },
    ]);
    expect(result[0]).toMatchObject({ title: 'Truk CDD Samarinda #AAA-PAID', quantity: 2 });
    expect(result[1].title).toBe('Pesanan #-REVERSE');
  });
});

describe('SellerTrackingPage', () => {
  const truck = {
    id: 'truck',
    name: 'Truk CDD Box',
    status: 'ACTIVE',
    totalQuantity: 3,
    locationMode: 'MOVING',
    category: { id: 'cat-truck', name: 'Sewa Truk', trackingEnabled: true },
    metadata: { address: { provinceCode: '64', regencyCode: '64.72' } },
  } as unknown as Asset;
  const warehouse = {
    id: 'warehouse',
    name: 'Gudang Berpendingin',
    status: 'ACTIVE',
    totalQuantity: 1,
    category: { id: 'cat-warehouse', name: 'Gudang', trackingEnabled: false },
  } as unknown as Asset;
  const unit: OwnedTrackingUnit = {
    id: 'unit-1',
    assetId: 'truck',
    asset: { id: 'truck', name: 'Truk CDD Box' },
    label: 'Truk CDD 01',
    catalogVisible: false,
    assignment: null,
    routeCoordinates: [
      [117.1, -0.5],
      [117.2, -0.5],
    ],
    durationSeconds: 1800,
    source: 'SIMULATED',
    isLiveGps: false,
    simulationState: 'RUNNING',
    precision: 'EXACT_SIMULATION',
    position: { longitude: 117.15, latitude: -0.5, generatedAt: '2026-11-01T00:00:00.000Z' },
  };
  const page = <T>(items: T[]) => ({
    items,
    meta: { page: 1, limit: 50, total: items.length, totalPages: 1 },
    pollAfterSeconds: 5,
    source: 'SIMULATED' as const,
    isLiveGps: false as const,
  });
  let tracking: {
    mine: jest.Mock<TrackingApiService['mine']>;
    create: jest.Mock<TrackingApiService['create']>;
    updateRoute: jest.Mock<TrackingApiService['updateRoute']>;
  };

  beforeAll(() => {
    Object.assign(globalThis, { ResizeObserver: globalThis.ResizeObserver ?? ResizeObserverStub });
  });

  beforeEach(() => {
    tracking = {
      mine: jest.fn<TrackingApiService['mine']>(() => of(page([unit]))),
      create: jest.fn<TrackingApiService['create']>(),
      updateRoute: jest.fn<TrackingApiService['updateRoute']>(
        (_id, routeCoordinates, durationSeconds) =>
          of({ ...unit, routeCoordinates, durationSeconds }),
      ),
    };
    TestBed.configureTestingModule({
      imports: [SellerTrackingPage],
      providers: [
        provideRouter([]),
        { provide: TrackingApiService, useValue: tracking },
        {
          provide: SellerApiService,
          useValue: { listMyListings: () => of({ ...page([truck, warehouse]) }) },
        },
        {
          provide: OperationsApiService,
          useValue: {
            listMyOrderWorkspace: () =>
              of({
                items: [],
                meta: { page: 1, limit: 24, total: 0, totalPages: 0 },
                facets: {},
              }),
          },
        },
      ],
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function render() {
    const fixture = TestBed.createComponent(SellerTrackingPage);
    fixture.detectChanges();
    return fixture;
  }

  it('offers only listings whose category the Admin opened for tracking', () => {
    const fixture = render();
    fixture.componentInstance.openForm();
    fixture.detectChanges();

    const options = Array.from<HTMLOptionElement>(
      fixture.nativeElement.querySelectorAll('select[name="assetId"] option'),
    ).map((option) => option.textContent?.trim());
    expect(options).toHaveLength(1);
    expect(options[0]).toContain('Truk CDD Box');
  });

  it('keeps a fixed listing out of tracking even in a tracked category', () => {
    const fixture = render();
    const page = fixture.componentInstance;
    page.listings.update((items) => [
      ...items,
      { ...truck, id: 'depot', name: 'Pool Truk Tetap', locationMode: 'FIXED' } as Asset,
    ]);
    expect(page.trackableListings().map((asset) => asset.id)).toEqual(['truck']);
    expect(page.fixedInTrackedCategory().map((asset) => asset.id)).toEqual(['depot']);
  });

  it('corrects the route of an existing unit without registering a new one', () => {
    const fixture = render();
    const page = fixture.componentInstance;
    page.openRouteEditor(page.units()[0]);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('#unit-form-title').textContent).toContain(
      'Ubah rute Truk CDD 01',
    );
    expect(fixture.nativeElement.querySelector('select[name="assetId"]')).toBeNull();
    page.useTownRoute();
    page.submit();

    expect(tracking.create).not.toHaveBeenCalled();
    expect(tracking.updateRoute).toHaveBeenCalledWith('unit-1', expect.any(Array), 1800);
    expect(page.notice()).toContain('Rute Truk CDD 01 diperbarui');
    expect(page.formOpen()).toBe(false);
  });

  it('lists every scheduled order of a unit in the queue, by day in WIB, without a release option', () => {
    const queued: OwnedTrackingUnit = {
      ...unit,
      assignment: { targetType: 'RENTAL_ORDER', targetId: 'aaaaaaaa-0000-0000-0000-000000000001' },
      scheduledAssignments: [
        {
          targetType: 'RENTAL_ORDER',
          targetId: 'aaaaaaaa-0000-0000-0000-000000000001',
          startAt: '2099-11-16T02:00:00.000Z',
          endAt: '2099-11-16T06:00:00.000Z',
        },
        {
          targetType: 'AUCTION_ORDER',
          targetId: 'bbbbbbbb-0000-0000-0000-000000000002',
          startAt: '2099-11-16T18:00:00.000Z',
          endAt: '2099-11-17T06:00:00.000Z',
        },
      ],
    };
    tracking.mine.mockReturnValue(of(page([queued])));
    const fixture = render();
    const element: HTMLElement = fixture.nativeElement;

    // 16 Nov 18:00 UTC is already 17 Nov in WIB, so the two orders fall on two days.
    const days = Array.from(element.querySelectorAll('.queue-day h3')).map((day) =>
      day.textContent?.trim(),
    );
    expect(days).toHaveLength(2);
    expect(days[1]).toContain('17 Nov');
    const links = Array.from<HTMLAnchorElement>(element.querySelectorAll('.queue-order')).map(
      (link) => link.getAttribute('href'),
    );
    expect(links).toEqual([
      '/orders/rentals/aaaaaaaa-0000-0000-0000-000000000001',
      '/orders/bbbbbbbb-0000-0000-0000-000000000002',
    ]);
    expect(element.querySelectorAll('.unit-schedule li')).toHaveLength(2);
    expect(element.querySelector('.unit-schedule')?.textContent).toContain('09.00');
    const options = Array.from(element.querySelectorAll('select[name="assignment-unit-1"] option'));
    expect(options.map((option) => option.textContent?.trim())).not.toContain('Tidak ditugaskan');
  });

  it('adds a unit to another order without touching its other assignments', () => {
    const fixture = render();
    const page = fixture.componentInstance;
    const target = { targetType: 'RENTAL_ORDER' as const, targetId: 'order-b' };
    page.orders.set([
      {
        target,
        assetId: 'truck',
        title: 'Truk CDD Box #ORDERB',
        startAt: '2099-11-18T02:00:00.000Z',
        endAt: '2099-11-18T06:00:00.000Z',
        quantity: 1,
      },
    ]);
    const assign = jest.fn<TrackingApiService['assign']>(() => of(unit));
    (tracking as unknown as { assign: typeof assign }).assign = assign;
    const select = document.createElement('select');
    select.innerHTML = '<option value="RENTAL_ORDER:order-b">B</option>';
    select.value = 'RENTAL_ORDER:order-b';

    page.addAssignment(page.units()[0], select);

    expect(assign).toHaveBeenCalledWith('unit-1', target);
    expect(select.value).toBe('');
  });
});
