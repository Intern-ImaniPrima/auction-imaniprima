import { ButtonDirective } from '../../shared/button/button.directive';
import { AppFeedback } from '../../shared/feedback/feedback';
import { DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  HostListener,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';
import { Observable, forkJoin } from 'rxjs';
import { collectPages } from '../../core/pagination';

import { listingArea } from '../../core/listing-location';
import { Asset } from '../../core/models';
import { OperationsApiService, OrderWorkspaceItem } from '../../core/operations-api.service';
import {
  MAX_ROUTE_KM,
  MAX_ROUTE_POINTS,
  cityRoute,
  routeLengthKm,
  townRoute,
} from '../../core/sample-route';
import { SellerApiService } from '../../core/seller-api.service';
import {
  OwnedTrackingUnit,
  ScheduledAssignment,
  TrackingApiService,
  TrackingTarget,
} from '../../core/tracking-api.service';
import { resolveTrackingVehicleKind } from '../../core/tracking-marker-icon';
import { pollWhileVisible } from '../../core/visible-polling';
import { Spinner } from '../../shared/spinner/spinner';
import { PlaceSearch } from '../../shared/place-search/place-search';
import { PlaceResult } from '../../core/map-services';
import { parsePoint } from '../../shared/location-picker/point-input';
import {
  TrackingMap,
  TrackingMapPoint,
  TrackingMapRoute,
} from '../../shared/tracking-map/tracking-map';
import { ToastService } from '../../shared/feedback/toast.service';

const POLL_SECONDS = 5;
// Read pages sequentially so older, still-active orders remain assignable.
const ORDER_PAGE_LIMIT = 24;

// One-way travel times a Seller can pick for the sample route.
export const DURATION_OPTIONS = [
  { seconds: 300, label: '5 menit' },
  { seconds: 900, label: '15 menit' },
  { seconds: 1800, label: '30 menit' },
  { seconds: 3600, label: '1 jam' },
  { seconds: 3 * 3600, label: '3 jam' },
  { seconds: 8 * 3600, label: '8 jam' },
];

// A paid order a unit can serve: confirmed and not yet over.
// One line of the fleet queue: which unit serves which of the Seller's own orders, and when.
export interface QueueEntry {
  key: string;
  unitId: string;
  unitLabel: string;
  title: string;
  link: string[];
  startAt: string | null;
  endAt: string | null;
  running: boolean;
}

export interface QueueDay {
  day: string;
  entries: QueueEntry[];
}

const WIB_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' });

export interface AssignableOrder {
  target: TrackingTarget;
  assetId: string;
  title: string;
  startAt: string;
  endAt: string;
  quantity: number;
}

interface UnitDraft {
  assetId: string;
  label: string;
  route: [number, number][];
  durationSeconds: number;
  catalogVisible: boolean;
}

// The Seller registers simulated tracking units for their own listings, shows a coarse position
// in the catalog when they want, and assigns a unit to a paid order so its parties can follow it.
@Component({
  selector: 'app-seller-tracking-page',
  imports: [
    DatePipe,
    FormsModule,
    RouterLink,
    TrackingMap,
    Spinner,
    AppIcon,
    AppFeedback,
    PlaceSearch,
    ButtonDirective,
  ],
  templateUrl: './seller-tracking-page.html',
  styleUrl: './seller-tracking-page.scss',
})
export class SellerTrackingPage {
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  readonly requestedAssetId = this.route.snapshot.queryParamMap.get('assetId');
  readonly returnToSetup = this.route.snapshot.queryParamMap.get('setup') === '1';
  readonly contextError = signal<string | null>(null);
  private readonly tracking = inject(TrackingApiService);
  private readonly seller = inject(SellerApiService);
  private readonly operations = inject(OperationsApiService);
  private readonly map = viewChild(TrackingMap);

  readonly durationOptions = DURATION_OPTIONS;
  readonly maxRouteKm = MAX_ROUTE_KM;

  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly pollFailed = signal(false);
  readonly listings = signal<Asset[]>([]);
  readonly units = signal<OwnedTrackingUnit[]>([]);
  readonly orders = signal<AssignableOrder[]>([]);
  readonly selectedUnitId = signal<string | null>(null);
  // Per-unit action in flight and per-unit error, so one card's failure stays on that card.
  readonly busy = signal<Record<string, boolean>>({});
  readonly unitErrors = signal<Record<string, string>>({});
  readonly retireConfirmationId = signal<string | null>(null);

  // Only moving listings in a category the Admin opened for tracking can take a unit.
  readonly trackableListings = computed(() =>
    this.listings().filter(
      (asset) => asset.category?.trackingEnabled && asset.locationMode === 'MOVING',
    ),
  );
  // Listings that would qualify once the Seller marks them as moving assets.
  readonly fixedInTrackedCategory = computed(() =>
    this.listings().filter(
      (asset) => asset.category?.trackingEnabled && asset.locationMode !== 'MOVING',
    ),
  );

  readonly formOpen = signal(false);
  // Set while the form corrects the route of an existing unit instead of adding one.
  readonly editingUnit = signal<OwnedTrackingUnit | null>(null);
  readonly drawing = signal(false);
  private drawingSnapshot: [number, number][] | null = null;
  readonly routeInputError = signal<string | null>(null);
  readonly invalidRoutePoints = signal<ReadonlySet<[number, number]>>(new Set());
  readonly hasInvalidRoutePoints = computed(() =>
    this.draft().route.some((point) => this.invalidRoutePoints().has(point)),
  );
  readonly creating = signal(false);
  readonly formError = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly draft = signal<UnitDraft>(emptyDraft());

  readonly draftListing = computed(
    () => this.listings().find((asset) => asset.id === this.draft().assetId) ?? null,
  );
  readonly draftArea = computed(() => {
    const listing = this.draftListing();
    return listing ? listingArea(listing) : null;
  });
  readonly draftTownRoute = computed(() => {
    const area = this.draftArea();
    return area ? townRoute(area.code) : null;
  });
  readonly draftRouteKm = computed(() => routeLengthKm(this.draft().route));
  // The stock check comes first: no route or name can make a full listing take another unit.
  readonly draftProblem = computed(() => {
    const draft = this.draft();
    if (!this.editingUnit()) {
      if (!draft.assetId) return 'Pilih produk.';
      const listing = this.draftListing();
      if (listing && this.registeredFor(listing.id) >= (listing.totalQuantity ?? 1))
        return 'Semua unit stok produk ini sudah terdaftar. Pensiunkan unit lama atau tambah stok produk.';
      if (draft.label.trim().length < 2) return 'Isi nama unit minimal 2 karakter.';
    }
    if (draft.route.length < 2) return 'Buat rute contoh atau klik minimal dua titik di peta.';
    if (this.draftRouteKm() <= 0) return 'Titik rute tidak boleh sama semua.';
    if (this.draftRouteKm() > MAX_ROUTE_KM)
      return `Rute terlalu panjang (maksimal ${MAX_ROUTE_KM} km).`;
    return null;
  });

  // Units of the listing the Seller is adding to, used for the stock hint.
  registeredFor(assetId: string): number {
    return this.units().filter((unit) => unit.assetId === assetId).length;
  }

  readonly mapPoints = computed<TrackingMapPoint[]>(() =>
    this.units().map((unit) => ({
      id: unit.id,
      longitude: unit.position.longitude,
      latitude: unit.position.latitude,
      label: unit.label,
      paused: unit.simulationState === 'PAUSED',
      vehicleKind: resolveTrackingVehicleKind({
        categorySlug: unit.asset?.category?.slug,
        categoryName: unit.asset?.category?.name,
        assetName: unit.asset?.name,
        label: unit.label,
      }),
    })),
  );
  readonly mapRoutes = computed<TrackingMapRoute[]>(() => {
    if (this.formOpen()) {
      return this.draft().route.length ? [{ id: 'draft', coordinates: this.draft().route }] : [];
    }
    const selected = this.units().find((unit) => unit.id === this.selectedUnitId());
    return selected ? [{ id: selected.id, coordinates: selected.routeCoordinates }] : [];
  });

  constructor() {
    this.load();
    const subscription = pollWhileVisible(() => this.tracking.mine(), POLL_SECONDS).subscribe(
      (result) => {
        if (this.loading()) return;
        if (!result.ok) {
          this.pollFailed.set(true);
          return;
        }
        this.pollFailed.set(false);
        this.units.set(result.data.items);
      },
    );
    inject(DestroyRef).onDestroy(() => subscription.unsubscribe());
  }

  load(): void {
    this.loading.set(true);
    this.loadError.set(null);
    forkJoin({
      units: this.tracking.mine(),
      listings: this.seller.listMyListings({ limit: 100 }),
      orders: this.recentOrders(),
    }).subscribe({
      next: ({ units, listings, orders }) => {
        this.units.set(units.items);
        this.listings.set(listings.items.filter((asset) => asset.status !== 'ARCHIVED'));
        this.orders.set(assignableOrders(orders, new Date()));
        this.loading.set(false);
        if (
          this.requestedAssetId &&
          this.route.snapshot.queryParamMap.get('create') === '1' &&
          !this.formOpen()
        ) {
          this.openForm();
        }
      },
      error: (error) => {
        this.loadError.set(error?.error?.message || 'Data pelacakan belum dapat dimuat.');
        this.loading.set(false);
      },
    });
  }

  private recentOrders(): Observable<OrderWorkspaceItem[]> {
    const page = (number: number) =>
      this.operations.listMyOrderWorkspace({
        statusGroup: 'ALL',
        page: number,
        limit: ORDER_PAGE_LIMIT,
      });
    return collectPages(page);
  }

  ordersFor(unit: OwnedTrackingUnit): AssignableOrder[] {
    return this.orders().filter((order) => order.assetId === unit.assetId);
  }

  // Orders this unit could still be added to; the server refuses overlaps and full orders.
  addableOrders(unit: OwnedTrackingUnit): AssignableOrder[] {
    const scheduled = new Set(this.scheduleFor(unit).map((item) => this.targetKey(item)));
    return this.ordersFor(unit).filter((order) => !scheduled.has(this.targetKey(order.target)));
  }

  // Every confirmed order the unit serves; an older API only names the earliest one.
  scheduleFor(unit: OwnedTrackingUnit): Array<TrackingTarget & Partial<ScheduledAssignment>> {
    if (unit.scheduledAssignments) return unit.scheduledAssignments;
    return unit.assignment ? [unit.assignment] : [];
  }

  // The fleet queue: every unit's assignments in time order, grouped by day in WIB.
  readonly queue = computed<QueueDay[]>(() => {
    const now = Date.now();
    const entries = this.units()
      .flatMap((unit) =>
        this.scheduleFor(unit).map((item) => ({
          key: `${unit.id}:${this.targetKey(item)}`,
          unitId: unit.id,
          unitLabel: unit.label,
          title: this.orderTitle(item),
          link: orderLink(item),
          startAt: item.startAt ?? null,
          endAt: item.endAt ?? null,
          running:
            !!item.startAt &&
            !!item.endAt &&
            new Date(item.startAt).getTime() <= now &&
            now < new Date(item.endAt).getTime(),
        })),
      )
      .sort((left, right) => (left.startAt ?? '').localeCompare(right.startAt ?? ''));
    const days = new Map<string, QueueEntry[]>();
    for (const entry of entries) {
      const day = entry.startAt ? WIB_DAY.format(new Date(entry.startAt)) : '';
      days.set(day, [...(days.get(day) ?? []), entry]);
    }
    return [...days].map(([day, dayEntries]) => ({ day, entries: dayEntries }));
  });

  orderTitle(target: TrackingTarget): string {
    const order = this.orders().find((item) => item.target.targetId === target.targetId);
    return order?.title ?? `Pesanan #${target.targetId.slice(-8).toUpperCase()}`;
  }

  orderLink(target: TrackingTarget): string[] {
    return orderLink(target);
  }

  isRunning(item: Partial<ScheduledAssignment>): boolean {
    if (!item.startAt || !item.endAt) return false;
    const now = Date.now();
    return new Date(item.startAt).getTime() <= now && now < new Date(item.endAt).getTime();
  }

  targetKey(target: TrackingTarget | null): string {
    return target ? `${target.targetType}:${target.targetId}` : '';
  }

  // Form

  openForm(): void {
    this.invalidRoutePoints.set(new Set());
    this.drawing.set(false);
    this.drawingSnapshot = null;
    this.routeInputError.set(null);
    this.formError.set(null);
    this.notice.set(null);
    this.editingUnit.set(null);
    const listing = this.requestedAssetId
      ? this.trackableListings().find((item) => item.id === this.requestedAssetId)
      : this.trackableListings()[0];
    if (this.requestedAssetId && !listing) {
      this.contextError.set(
        'Produk yang dipilih belum dapat didaftarkan untuk pelacakan. Kembali ke produk untuk memeriksa lokasi bergerak dan izin kategorinya.',
      );
      return;
    }
    this.contextError.set(null);
    this.draft.set({ ...emptyDraft(), assetId: listing?.id ?? '' });
    this.formOpen.set(true);
  }

  openRouteEditor(unit: OwnedTrackingUnit): void {
    this.invalidRoutePoints.set(new Set());
    this.drawing.set(false);
    this.drawingSnapshot = null;
    this.routeInputError.set(null);
    this.formError.set(null);
    this.notice.set(null);
    this.editingUnit.set(unit);
    this.draft.set({
      assetId: unit.assetId,
      label: unit.label,
      route: unit.routeCoordinates,
      durationSeconds: unit.durationSeconds,
      catalogVisible: unit.catalogVisible,
    });
    this.formOpen.set(true);
    queueMicrotask(() => this.map()?.frameAll());
  }

  closeForm(): void {
    this.formOpen.set(false);
    this.drawing.set(false);
    this.drawingSnapshot = null;
    this.editingUnit.set(null);
  }

  private syncRouteInputError(): void {
    if (!this.hasInvalidRoutePoints()) {
      this.routeInputError.set(null);
    }
  }

  updateDraft(change: Partial<UnitDraft>): void {
    if (change.assetId !== undefined && change.assetId !== this.draft().assetId) {
      this.drawing.set(false);
      this.drawingSnapshot = null;
      this.syncRouteInputError();
    }
    this.draft.update((draft) => ({ ...draft, ...change }));
  }

  useCityRoute(): void {
    const area = this.draftArea();
    if (!area) return;
    this.drawing.set(false);
    this.drawingSnapshot = null;
    this.updateDraft({ route: cityRoute(area) });
    this.syncRouteInputError();
    queueMicrotask(() => this.map()?.frameAll());
  }

  useTownRoute(): void {
    const route = this.draftTownRoute();
    if (!route) return;
    this.drawing.set(false);
    this.drawingSnapshot = null;
    this.updateDraft({ route });
    this.syncRouteInputError();
    queueMicrotask(() => this.map()?.frameAll());
  }

  addRoutePoint(point: [number, number]): void {
    if (!this.drawing() || this.draft().route.length >= MAX_ROUTE_POINTS) return;
    this.updateDraft({ route: [...this.draft().route, point] });
  }

  startDrawing(): void {
    if (this.drawing()) {
      this.finishDrawing();
      return;
    }
    this.drawingSnapshot = this.draft().route.map((point) => [...point]);
    this.syncRouteInputError();
    this.drawing.set(true);
  }

  finishDrawing(): void {
    this.drawing.set(false);
    this.drawingSnapshot = null;
  }

  @HostListener('document:keydown.escape')
  cancelDrawing(): void {
    if (!this.drawing()) return;
    if (this.drawingSnapshot) this.updateDraft({ route: this.drawingSnapshot });
    this.drawing.set(false);
    this.drawingSnapshot = null;
    this.syncRouteInputError();
  }

  undoRoutePoint(): void {
    this.updateDraft({ route: this.draft().route.slice(0, -1) });
    this.syncRouteInputError();
  }

  removeRoutePoint(index: number): void {
    this.updateDraft({ route: this.draft().route.filter((_, position) => position !== index) });
    this.syncRouteInputError();
  }

  focusRoutePoint(index: number): void {
    const point = this.draft().route[index];
    if (point) this.map()?.centerOnPoint(point);
  }

  removeMapRoutePoint(event: { routeId: string; index: number }): void {
    if (!this.formOpen() || this.creating() || event.routeId !== 'draft') return;
    if (
      !Number.isInteger(event.index) ||
      event.index < 0 ||
      event.index >= this.draft().route.length
    )
      return;
    this.removeRoutePoint(event.index);
  }

  clearRoute(): void {
    this.updateDraft({ route: [] });
    this.syncRouteInputError();
  }

  addPlace(place: PlaceResult): void {
    if (this.draft().route.length >= MAX_ROUTE_POINTS) {
      this.routeInputError.set(`Maksimal ${MAX_ROUTE_POINTS} titik rute.`);
      return;
    }
    this.updateDraft({
      route: [...this.draft().route, [place.point.longitude, place.point.latitude]],
    });
    this.syncRouteInputError();
    queueMicrotask(() => this.map()?.frameAll());
  }

  updateRoutePoint(index: number, latitude: string, longitude: string): void {
    const point = parsePoint(latitude, longitude);
    if (!point) {
      const current = this.draft().route[index];
      if (current) this.invalidRoutePoints.update((points) => new Set([...points, current]));
      this.routeInputError.set('Isi latitude -90 sampai 90 dan longitude -180 sampai 180.');
      return;
    }
    this.updateDraft({
      route: this.draft().route.map((old, position) =>
        position === index ? [point.longitude, point.latitude] : old,
      ),
    });
    this.syncRouteInputError();
  }

  submit(): void {
    if (
      this.draftProblem() ||
      this.routeInputError() ||
      this.hasInvalidRoutePoints() ||
      this.drawing() ||
      this.creating()
    )
      return;
    const draft = this.draft();
    this.creating.set(true);
    this.formError.set(null);
    const editing = this.editingUnit();
    if (editing) {
      this.tracking.updateRoute(editing.id, draft.route, draft.durationSeconds).subscribe({
        next: (unit) => {
          this.units.update((units) => units.map((item) => (item.id === unit.id ? unit : item)));
          this.creating.set(false);
          this.closeForm();
          this.selectedUnitId.set(unit.id);
          this.toast.success(
            `Rute ${unit.label} diperbarui; unit mulai lagi dari titik awal rute.`,
          );
        },
        error: (error) => {
          this.creating.set(false);
          this.formError.set(error?.error?.message || 'Rute belum dapat disimpan.');
        },
      });
      return;
    }
    this.tracking
      .create({
        assetId: draft.assetId,
        label: draft.label.trim(),
        routeCoordinates: draft.route,
        durationSeconds: draft.durationSeconds,
        catalogVisible: draft.catalogVisible,
      })
      .subscribe({
        next: (unit) => {
          this.units.update((units) => [...units, unit]);
          this.creating.set(false);
          this.closeForm();
          this.selectedUnitId.set(unit.id);
          this.toast.success(`${unit.label} terdaftar dan mulai bergerak di rute contoh.`);
        },
        error: (error) => {
          this.creating.set(false);
          this.formError.set(error?.error?.message || 'Unit belum dapat didaftarkan.');
        },
      });
  }

  // Unit actions

  togglePaused(unit: OwnedTrackingUnit): void {
    this.run(unit, this.tracking.setPaused(unit.id, unit.simulationState !== 'PAUSED'));
  }

  toggleCatalog(unit: OwnedTrackingUnit): void {
    this.run(unit, this.tracking.setCatalogVisible(unit.id, !unit.catalogVisible));
  }

  // Adds one more order to the unit's queue. Other assignments stay; replacing the vehicle of an
  // order happens on that order's page, never by releasing the whole queue from here.
  addAssignment(unit: OwnedTrackingUnit, select: HTMLSelectElement): void {
    const order = this.orders().find((item) => this.targetKey(item.target) === select.value);
    select.value = '';
    if (!order) return;
    this.run(unit, this.tracking.assign(unit.id, order.target));
  }

  retire(unit: OwnedTrackingUnit): void {
    this.retireConfirmationId.set(null);
    this.setBusy(unit.id, true);
    this.tracking.retire(unit.id).subscribe({
      next: () => {
        this.setBusy(unit.id, false);
        this.units.update((units) => units.filter((item) => item.id !== unit.id));
        this.toast.success(`${unit.label} dipensiunkan dan tidak lagi ditampilkan.`);
      },
      error: (error) => this.fail(unit, error, 'Unit belum dapat dipensiunkan.'),
    });
  }

  private run(
    unit: OwnedTrackingUnit,
    request: ReturnType<TrackingApiService['setPaused']>,
    onError?: () => void,
  ): void {
    this.setBusy(unit.id, true);
    this.unitErrors.update((errors) => ({ ...errors, [unit.id]: '' }));
    request.subscribe({
      next: (updated) => {
        this.setBusy(unit.id, false);
        this.units.update((units) =>
          units.map((item) => (item.id === updated.id ? updated : item)),
        );
      },
      error: (error) => {
        onError?.();
        this.fail(unit, error, 'Perubahan belum tersimpan.');
      },
    });
  }

  private fail(unit: OwnedTrackingUnit, error: { error?: { message?: string } }, fallback: string) {
    this.setBusy(unit.id, false);
    this.unitErrors.update((errors) => ({
      ...errors,
      [unit.id]: error?.error?.message || fallback,
    }));
  }

  private setBusy(id: string, value: boolean): void {
    this.busy.update((busy) => ({ ...busy, [id]: value }));
  }
}

function emptyDraft(): UnitDraft {
  return { assetId: '', label: '', route: [], durationSeconds: 1800, catalogVisible: false };
}

export function orderLink(target: TrackingTarget): string[] {
  return target.targetType === 'RENTAL_ORDER'
    ? ['/orders/rentals', target.targetId]
    : ['/orders', target.targetId];
}

export function assignableOrders(items: OrderWorkspaceItem[], now: Date): AssignableOrder[] {
  return items.flatMap((item) => {
    const order = item.kind === 'RENTAL' ? item.rental : item.order;
    if (!order || order.status !== 'CONFIRMED' || !order.bookingStartAt || !order.bookingEndAt) {
      return [];
    }
    if (new Date(order.bookingEndAt) <= now || !order.assetId) return [];
    const name = order.asset?.name || 'Pesanan';
    return [
      {
        target: {
          targetType: item.kind === 'RENTAL' ? 'RENTAL_ORDER' : 'AUCTION_ORDER',
          targetId: order.id,
        },
        assetId: order.assetId,
        title: `${name} #${order.id.slice(-8).toUpperCase()}`,
        startAt: order.bookingStartAt,
        endAt: order.bookingEndAt,
        quantity: order.quantity ?? 1,
      },
    ];
  });
}
