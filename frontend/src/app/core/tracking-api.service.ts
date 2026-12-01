import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { ApiClientService } from './api-client.service';

// Positions are always a labelled simulation along a sample route; there is no GPS or AIS
// device behind them. generatedAt is when the server computed the frame, not a signal time.
export interface TrackingFrame {
  source: 'SIMULATED';
  isLiveGps: false;
  simulationState: 'RUNNING' | 'PAUSED';
  precision: 'APPROXIMATE_SIMULATION' | 'EXACT_SIMULATION';
  position: { longitude: number; latitude: number; generatedAt: string };
  gridDegrees?: number;
}

export interface TrackingAssetSummary {
  id: string;
  name: string;
  category?: { id: string; name: string; slug: string } | null;
}

export type TrackingTargetType = 'RENTAL_ORDER' | 'AUCTION_ORDER';

export interface TrackingTarget {
  targetType: TrackingTargetType;
  targetId: string;
}

// Catalog view: coarse grid, no label, route or assignment.
export interface CatalogTrackingUnit extends TrackingFrame {
  id: string;
  assetId: string;
  asset: TrackingAssetSummary;
}

// One confirmed order a unit serves, in UTC. A unit can serve several orders that do not overlap.
export interface ScheduledAssignment extends TrackingTarget {
  startAt: string;
  endAt: string;
}

// Owner view of the Seller's own units.
export interface OwnedTrackingUnit extends CatalogTrackingUnit {
  label: string;
  catalogVisible: boolean;
  // Earliest confirmed order that has not ended; kept for older clients.
  assignment: TrackingTarget | null;
  // Every confirmed order not yet ended, earliest first. Absent on an older API.
  scheduledAssignments?: ScheduledAssignment[];
  routeCoordinates: [number, number][];
  durationSeconds: number;
}

export interface OrderTrackingUnit extends TrackingFrame {
  id: string;
  assetId: string;
  label: string;
  asset?: TrackingAssetSummary;
}

export interface TrackingPage<T> {
  items: T[];
  meta: { page: number; limit: number; total: number; totalPages: number };
  pollAfterSeconds: number;
  source: 'SIMULATED';
  isLiveGps: false;
}

// Coordinates are only sent while the paid order is in use; every other state has none.
export type OrderTrackingState =
  | 'ACTIVE'
  | 'SCHEDULED'
  | 'AWAITING_PAYMENT'
  | 'ENDED'
  | 'CANCELLED'
  | 'NOT_CONFIGURED'
  | 'NOT_OFFERED';

export interface OrderTracking extends TrackingPage<OrderTrackingUnit> {
  state: OrderTrackingState;
  requiredQuantity?: number;
}

export interface TrackingCandidatePage {
  requiredQuantity: number;
  items: {
    id: string;
    label: string;
    selected: boolean;
    selectable: boolean;
    reason: string | null;
  }[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

export interface TrackingQuery {
  assetId?: string;
  categoryId?: string;
  q?: string;
  page?: number;
  limit?: number;
}

// Seller-only assignment names, including history. Never contains positions or other orders.
export interface AssignedTrackingPage {
  requiredQuantity: number;
  canChange: boolean;
  items: { id: string; label: string }[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

export interface CreateTrackingUnitPayload {
  assetId: string;
  label: string;
  routeCoordinates: [number, number][];
  durationSeconds: number;
  catalogVisible: boolean;
}

@Injectable({ providedIn: 'root' })
export class TrackingApiService {
  private readonly api = inject(ApiClientService);

  catalog(query: TrackingQuery = {}): Observable<TrackingPage<CatalogTrackingUnit>> {
    return this.api.get(`/tracking/catalog?${toParams(query)}`);
  }

  mine(query: TrackingQuery = {}): Observable<TrackingPage<OwnedTrackingUnit>> {
    return this.api.get(`/tracking/me?${toParams(query)}`);
  }

  create(payload: CreateTrackingUnitPayload): Observable<OwnedTrackingUnit> {
    return this.api.post('/tracking/units', payload);
  }

  setPaused(id: string, paused: boolean): Observable<OwnedTrackingUnit> {
    return this.api.patch(`/tracking/units/${id}`, { paused });
  }

  setCatalogVisible(id: string, catalogVisible: boolean): Observable<OwnedTrackingUnit> {
    return this.api.patch(`/tracking/units/${id}`, { catalogVisible });
  }

  // A new route starts the unit again from its first point.
  updateRoute(
    id: string,
    routeCoordinates: [number, number][],
    durationSeconds: number,
  ): Observable<OwnedTrackingUnit> {
    return this.api.patch(`/tracking/units/${id}`, { routeCoordinates, durationSeconds });
  }

  retire(id: string): Observable<{ id: string; retired: true }> {
    return this.api.delete(`/tracking/units/${id}`);
  }

  // null releases the unit from its current order.
  assign(id: string, target: TrackingTarget | null): Observable<OwnedTrackingUnit> {
    return this.api.put(
      `/tracking/units/${id}/assignment`,
      target ?? { targetType: null, targetId: null },
    );
  }

  forOrder(targetType: TrackingTargetType, targetId: string, page = 1): Observable<OrderTracking> {
    return this.api.get(`/tracking/orders/${targetType}/${targetId}?page=${page}&limit=50`);
  }

  candidates(
    targetType: TrackingTargetType,
    targetId: string,
    page = 1,
  ): Observable<TrackingCandidatePage> {
    return this.api.get(`/tracking/orders/${targetType}/${targetId}/units?page=${page}&limit=50`);
  }

  assigned(
    targetType: TrackingTargetType,
    targetId: string,
    page = 1,
  ): Observable<AssignedTrackingPage> {
    return this.api.get(
      `/tracking/orders/${targetType}/${targetId}/assignments?page=${page}&limit=50`,
    );
  }
}

function toParams(query: TrackingQuery): string {
  const params = new URLSearchParams({
    page: String(query.page ?? 1),
    limit: String(query.limit ?? 50),
  });
  if (query.assetId) params.set('assetId', query.assetId);
  if (query.categoryId) params.set('categoryId', query.categoryId);
  if (query.q) params.set('q', query.q);
  return params.toString();
}
