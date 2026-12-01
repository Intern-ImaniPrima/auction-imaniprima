import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { Asset, Order, RentalOrder } from '../../core/models';
import { OperationsApiService, OrderWorkspaceItem } from '../../core/operations-api.service';
import { SellerApiService } from '../../core/seller-api.service';
import { OwnedTrackingUnit, TrackingApiService } from '../../core/tracking-api.service';
import { SellerTrackingPage, assignableOrders } from './seller-tracking-page';
import { ToastService } from '../../shared/feedback/toast.service';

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

  it('restores the previous route on cancel and supports undo, removal and manual coordinates', () => {
    const fixture = render();
    const component = fixture.componentInstance;
    component.openRouteEditor(unit);
    const saved = component.draft().route.map((point) => [...point]);
    component.startDrawing();
    component.addRoutePoint([117.3, -0.5]);
    expect(component.draft().route).toHaveLength(3);
    component.undoRoutePoint();
    expect(component.draft().route).toEqual(saved);
    component.addRoutePoint([117.4, -0.5]);
    component.cancelDrawing();
    expect(component.draft().route).toEqual(saved);
    expect(component.drawing()).toBe(false);
    component.updateRoutePoint(0, '-0.6', '117.2');
    expect(component.draft().route[0]).toEqual([117.2, -0.6]);
    component.updateRoutePoint(0, '91', '117.2');
    expect(component.routeInputError()).toContain('latitude');
    component.updateRoutePoint(1, '-0.5', '117.2');
    expect(component.hasInvalidRoutePoints()).toBe(true);
    component.submit();
    expect(tracking.updateRoute).not.toHaveBeenCalled();
    component.updateRoutePoint(0, '-0.6', '117.2');
    expect(component.hasInvalidRoutePoints()).toBe(false);
    component.removeRoutePoint(1);
    expect(component.draft().route).toHaveLength(1);
    component.clearRoute();
    expect(component.draft().route).toEqual([]);
  });

  it('does not publish while selecting points and accepts manual place results', () => {
    const fixture = render();
    const component = fixture.componentInstance;
    component.openRouteEditor(unit);
    component.startDrawing();
    component.submit();
    expect(tracking.updateRoute).not.toHaveBeenCalled();
    component.cancelDrawing();
    component.clearRoute();
    component.addPlace({
      id: 'a',
      label: 'Awal',
      address: 'Awal',
      point: { latitude: -0.5, longitude: 117.1 },
    });
    component.addPlace({
      id: 'b',
      label: 'Tujuan',
      address: 'Tujuan',
      point: { latitude: -0.5, longitude: 117.2 },
    });
    expect(component.draft().route).toEqual([
      [117.1, -0.5],
      [117.2, -0.5],
    ]);
  });

  it('removes only the clicked draft point and preserves the other points and drawing session', () => {
    const fixture = render();
    const component = fixture.componentInstance;
    component.openRouteEditor(unit);
    component.startDrawing();
    component.addRoutePoint([117.3, -0.5]);
    component.removeMapRoutePoint({ routeId: 'draft', index: 2 });
    expect(component.draft().route).toEqual(unit.routeCoordinates);
    expect(component.drawing()).toBe(true);
    component.finishDrawing();
    component.removeMapRoutePoint({ routeId: 'draft', index: 1 });
    expect(component.draft().route).toEqual([unit.routeCoordinates[0]]);
    component.removeMapRoutePoint({ routeId: 'other', index: 0 });
    component.removeMapRoutePoint({ routeId: 'draft', index: -1 });
    expect(component.draft().route).toHaveLength(1);
    component.closeForm();
    component.removeMapRoutePoint({ routeId: 'draft', index: 0 });
    expect(component.draft().route).toHaveLength(1);
  });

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

  it('opens the unit form with the produk supplied by the setup link and provides a return link', () => {
    TestBed.overrideProvider(ActivatedRoute, {
      useValue: {
        snapshot: {
          queryParamMap: convertToParamMap({ assetId: 'truck', create: '1', setup: '1' }),
        },
      },
    });
    const fixture = render();
    expect(fixture.componentInstance.formOpen()).toBe(true);
    expect(fixture.componentInstance.draft().assetId).toBe('truck');
    expect(fixture.nativeElement.querySelector('a[href="/assets/truck?setup=1"]')).not.toBeNull();
  });

  it('does not silently select another produk for an invalid tracking context', () => {
    TestBed.overrideProvider(ActivatedRoute, {
      useValue: {
        snapshot: { queryParamMap: convertToParamMap({ assetId: 'unknown', create: '1' }) },
      },
    });
    const fixture = render();
    expect(fixture.componentInstance.formOpen()).toBe(false);
    expect(fixture.componentInstance.contextError()).toContain('Produk yang dipilih');
  });

  it('keeps a fixed produk out of tracking even in a tracked category', () => {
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
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toContain(
      'Rute Truk CDD 01 diperbarui',
    );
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

  it('keeps routeInputError visible while invalid route points remain', () => {
    const fixture = render();
    const page = fixture.componentInstance;
    page.openRouteEditor(page.units()[0]);
    page.updateRoutePoint(0, '999', '106.8');
    expect(page.hasInvalidRoutePoints()).toBe(true);
    expect(page.routeInputError()).toBeTruthy();

    page.addPlace({
      label: 'Bandung',
      point: { latitude: -6.9175, longitude: 107.6191 },
    } as never);
    expect(page.hasInvalidRoutePoints()).toBe(true);
    expect(page.routeInputError()).toBeTruthy();
  });
});
