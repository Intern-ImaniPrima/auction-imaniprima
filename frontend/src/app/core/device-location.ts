import { Injectable, OnDestroy, signal } from '@angular/core';
import { MapPoint } from './models';

export interface DevicePosition extends MapPoint {
  accuracy: number;
  timestamp: number;
}

// Component-scoped: never sent to an API or substituted for a fleet unit's location.
@Injectable()
export class DeviceLocation implements OnDestroy {
  readonly position = signal<DevicePosition | null>(null);
  readonly active = signal(false);
  readonly error = signal<string | null>(null);
  private watchId: number | null = null;
  private generation = 0;

  start(): void {
    if (this.active()) return;
    this.error.set(null);
    if (!navigator.geolocation) {
      this.error.set('Browser tidak menyediakan lokasi perangkat.');
      return;
    }
    if (!window.isSecureContext && window.isSecureContext !== undefined) {
      this.error.set('Lokasi perangkat hanya tersedia melalui koneksi aman (HTTPS).');
      return;
    }
    const generation = ++this.generation;
    this.active.set(true);
    this.watchId = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => {
        if (generation !== this.generation) return;
        if (![coords.latitude, coords.longitude, coords.accuracy].every(Number.isFinite)) return;
        this.position.set({
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy: coords.accuracy,
          timestamp,
        });
        this.error.set(null);
      },
      (error) => {
        if (generation !== this.generation) return;
        this.stop();
        this.error.set(
          error.code === 1
            ? 'Izin lokasi ditolak. Izinkan lokasi melalui pengaturan situs browser.'
            : 'Lokasi perangkat belum dapat dibaca. Coba lagi.',
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 },
    );
  }
  stop(): void {
    this.generation++;
    if (this.watchId !== null) navigator.geolocation?.clearWatch(this.watchId);
    this.watchId = null;
    this.active.set(false);
    this.position.set(null);
  }
  ngOnDestroy(): void {
    this.stop();
  }
}
