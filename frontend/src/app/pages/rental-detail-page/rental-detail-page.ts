import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  LucideArrowRight,
  LucideBoxes,
  LucideCalendarDays,
  LucideCheckCircle2,
  LucideChevronLeft,
  LucideClock3,
  LucideFileText,
  LucideMapPin,
  LucideShieldCheck,
  LucideTruck,
  LucideUsers,
  LucideWarehouse,
} from '@lucide/angular';
import { forkJoin } from 'rxjs';

import { Asset, AssetType, Availability, ListingAttributeValue } from '../../core/models';
import { listingImageUrl } from '../../core/listing-media';
import { RentalApiService } from '../../core/rental-api.service';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import { RentalFlowSteps } from '../../shared/rental-flow-steps/rental-flow-steps';

@Component({
  selector: 'app-rental-detail-page',
  imports: [
    DatePipe,
    DecimalPipe,
    ReactiveFormsModule,
    RouterLink,
    LucideArrowRight,
    LucideBoxes,
    LucideCalendarDays,
    LucideCheckCircle2,
    LucideChevronLeft,
    LucideClock3,
    LucideFileText,
    LucideMapPin,
    LucideShieldCheck,
    LucideTruck,
    LucideUsers,
    LucideWarehouse,
    RentalFlowSteps,
  ],
  templateUrl: './rental-detail-page.html',
  styleUrl: './rental-detail-page.scss',
})
export class RentalDetailPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly rentalApi = inject(RentalApiService);
  private readonly session = inject(SessionService);
  private readonly store = inject(WorkspaceStoreService);

  readonly asset = signal<Asset | null>(null);
  readonly slots = signal<Availability[]>([]);
  readonly selectedSlotId = signal<string | null>(null);
  readonly loading = signal(true);
  readonly booking = signal(false);
  readonly error = signal<string | null>(null);
  readonly listingImageUrl = listingImageUrl;

  readonly form = this.fb.nonNullable.group({
    notes: ['', [Validators.minLength(2), Validators.maxLength(1000)]],
  });

  readonly selectedSlot = computed(
    () => this.slots().find((slot) => slot.id === this.selectedSlotId()) || null,
  );

  ngOnInit(): void {
    const assetId = this.route.snapshot.paramMap.get('assetId');

    if (!assetId) {
      this.error.set('Listing tidak ditemukan.');
      this.loading.set(false);
      return;
    }

    this.load(assetId);
  }

  selectSlot(id: string): void {
    this.error.set(null);
    this.selectedSlotId.set(id);
  }

  createBooking(): void {
    const selectedSlot = this.selectedSlot();

    if (!selectedSlot) {
      this.error.set('Pilih jadwal yang tersedia terlebih dahulu.');
      return;
    }

    if (this.booking()) {
      return;
    }

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.error.set('Periksa kembali catatan untuk seller.');
      return;
    }

    const notes = this.form.controls.notes.value.trim();
    this.booking.set(true);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      const rental = this.store.createRental(this.session.user(), {
        availabilityId: selectedSlot.id,
        notes: notes || undefined,
      });

      if (!rental) {
        this.error.set('Jadwal tidak dapat dipesan.');
        this.booking.set(false);
        return;
      }

      this.router.navigate(['/checkout/rentals', rental.id]);
      return;
    }

    this.rentalApi.create(selectedSlot.id, notes || undefined).subscribe({
      next: (rental) => this.router.navigate(['/checkout/rentals', rental.id]),
      error: (error) => {
        this.error.set(
          error?.error?.message || 'Pemesanan belum berhasil. Periksa kembali jadwal yang dipilih.',
        );
        this.booking.set(false);
      },
    });
  }

  assetTypeLabel(type: AssetType): string {
    const labels: Record<AssetType, string> = {
      DOCUMENT_HANDLING: 'Penanganan Dokumen',
      COURIER_SERVICE: 'Layanan Kurir',
      VEHICLE: 'Kendaraan',
      WAREHOUSE: 'Gudang',
      MANPOWER: 'Tenaga Kerja',
      OTHER: 'Layanan Lain',
    };

    return labels[type];
  }

  durationHours(slot: Availability): number {
    return Math.max(
      1,
      Math.round((new Date(slot.endAt).getTime() - new Date(slot.startAt).getTime()) / 3_600_000),
    );
  }

  attributeLabel(attribute: ListingAttributeValue): string {
    return attribute.categoryAttribute?.label || 'Spesifikasi';
  }

  attributeValue(attribute: ListingAttributeValue): string {
    const value = attribute.value;
    const optionLabels: Record<string, string> = {
      STANDARD: 'Standar',
      SECURE: 'Aman',
      PRIORITY: 'Prioritas',
      NEW: 'Baru',
      GOOD: 'Baik',
      FAIR: 'Cukup',
    };

    if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
    if (Array.isArray(value)) return value.join(', ');
    if (value && typeof value === 'object') return Object.values(value).join(' x ');
    if (typeof value === 'string' && optionLabels[value]) return optionLabels[value];
    return String(value ?? '-');
  }

  private load(assetId: string): void {
    if (this.session.mode() === 'demo') {
      const asset = this.store.assets().find((item) => item.id === assetId) || null;
      const slots = this.store
        .availabilities()
        .filter((slot) => slot.assetId === assetId && slot.status === 'AVAILABLE');
      this.setLoadedData(asset, slots);
      return;
    }

    forkJoin({
      asset: this.rentalApi.getAsset(assetId),
      availabilities: this.rentalApi.listAssetAvailabilities(assetId),
    }).subscribe({
      next: ({ asset, availabilities }) => this.setLoadedData(asset, availabilities.items),
      error: (error) => {
        this.error.set(error?.error?.message || 'Detail listing belum dapat dimuat.');
        this.loading.set(false);
      },
    });
  }

  private setLoadedData(asset: Asset | null, slots: Availability[]): void {
    const activeSlots = slots
      .filter((slot) => new Date(slot.endAt).getTime() > Date.now())
      .sort((left, right) => new Date(left.startAt).getTime() - new Date(right.startAt).getTime());

    this.asset.set(asset);
    this.slots.set(activeSlots);
    this.selectedSlotId.set(activeSlots[0]?.id || null);
    this.loading.set(false);
  }
}
