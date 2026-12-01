import { DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AppIcon } from '../icon/icon';
import { Subscription } from 'rxjs';

import {
  OrderTracking,
  TrackingApiService,
  TrackingTargetType,
} from '../../core/tracking-api.service';
import { pollWhileVisible } from '../../core/visible-polling';
import { resolveTrackingVehicleKind } from '../../core/tracking-marker-icon';
import { Spinner } from '../spinner/spinner';
import { TrackingMap, TrackingMapPoint } from '../tracking-map/tracking-map';

const POLL_SECONDS = 5;
// No coordinates will come back for these, so polling stops.
const FINAL_STATES = new Set(['ENDED', 'CANCELLED', 'NOT_OFFERED']);

// Simulated position of the units serving one paid order, for the Buyer, the Seller and Admin.
@Component({
  selector: 'app-order-tracking',
  imports: [DatePipe, RouterLink, TrackingMap, Spinner, AppIcon],
  templateUrl: './order-tracking.html',
  styleUrl: './order-tracking.scss',
})
export class OrderTrackingPanel {
  readonly targetType = input.required<TrackingTargetType>();
  readonly targetId = input.required<string>();
  readonly bookingStartAt = input<string | null | undefined>(null);
  readonly bookingEndAt = input<string | null | undefined>(null);
  // The Seller of the order gets a link to assign units.
  readonly sellerView = input(false);

  private readonly api = inject(TrackingApiService);
  private subscription: Subscription | null = null;

  readonly tracking = signal<OrderTracking | null>(null);
  readonly failed = signal(false);
  readonly selectedId = signal<string | null>(null);

  readonly state = computed(() => this.tracking()?.state ?? null);
  readonly points = computed<TrackingMapPoint[]>(() =>
    (this.tracking()?.items ?? []).map((unit) => ({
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
  readonly lastGeneratedAt = computed(() => {
    const times = (this.tracking()?.items ?? []).map((unit) => unit.position.generatedAt);
    return times.sort().at(-1) ?? null;
  });
  readonly hiddenCount = computed(() => {
    const tracking = this.tracking();
    return tracking ? Math.max(0, tracking.meta.total - tracking.items.length) : 0;
  });

  constructor() {
    effect(() => {
      const type = this.targetType();
      const id = this.targetId();
      this.start(type, id);
    });
    inject(DestroyRef).onDestroy(() => this.subscription?.unsubscribe());
  }

  retry(): void {
    this.start(this.targetType(), this.targetId());
  }

  private start(type: TrackingTargetType, id: string): void {
    this.subscription?.unsubscribe();
    this.tracking.set(null);
    this.failed.set(false);
    this.subscription = pollWhileVisible(() => this.api.forOrder(type, id), POLL_SECONDS).subscribe(
      (result) => {
        // A failed refresh keeps the last frame where it was and says so; it does not move
        // markers as if a new position had arrived.
        if (!result.ok) {
          this.failed.set(true);
          return;
        }
        this.failed.set(false);
        this.tracking.set(result.data);
        if (FINAL_STATES.has(result.data.state)) this.subscription?.unsubscribe();
      },
    );
  }
}
