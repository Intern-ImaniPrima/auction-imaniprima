import { ButtonDirective } from '../button/button.directive';
import { DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { AppIcon } from '../icon/icon';

import { RentalChangeRequest, RentalOrder } from '../../core/models';
import { RentalApiService } from '../../core/rental-api.service';
import { calculateRentalBillableUnits, rentalDurationUnitLabel } from '../../core/rental-booking';
import { nextWibMinute, parseWibDateTime, wibDateTime } from '../../core/wib-date-time';
import { DateTimeField } from '../date-time-field/date-time-field';
import { MoneyPipe } from '../money.pipe';

type Answer = 'accept' | 'reject' | 'withdraw';

// Moving a paid rental to another schedule needs both parties: one proposes, the other accepts
// or rejects. Until then the order keeps its schedule; the rate frozen at booking prices the new one.
@Component({
  selector: 'app-rental-change-panel',
  imports: [DatePipe, FormsModule, DateTimeField, MoneyPipe, AppIcon, ButtonDirective],
  templateUrl: './rental-change-panel.html',
  styleUrl: './rental-change-panel.scss',
})
export class RentalChangePanel {
  readonly rental = input.required<RentalOrder>();
  readonly viewerId = input.required<string>();
  readonly rentalChanged = output<RentalOrder>();

  private readonly api = inject(RentalApiService);
  private readonly destroyRef = inject(DestroyRef);
  private loadSubscription: Subscription | null = null;
  private viewKey = '';

  readonly items = signal<RentalChangeRequest[]>([]);
  readonly loaded = signal(false);
  readonly loadFailed = signal(false);
  readonly busy = signal<Answer | 'propose' | null>(null);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly formOpen = signal(false);
  readonly startAt = signal('');
  readonly endAt = signal('');
  private readonly nowMs = signal(Date.now());
  note = '';
  responseNote = '';

  readonly pending = computed(() => this.items().find((item) => item.status === 'PENDING') ?? null);
  readonly history = computed(() => this.items().filter((item) => item.status !== 'PENDING'));
  readonly isBuyer = computed(() => this.rental().buyerId === this.viewerId());
  readonly otherParty = computed(() => (this.isBuyer() ? 'Seller' : 'Buyer'));
  // Changes are open for paid rentals that have not started.
  readonly changeable = computed(() => {
    const rental = this.rental();
    return (
      rental.status === 'CONFIRMED' &&
      Boolean(rental.bookingStartAt) &&
      Date.parse(rental.bookingStartAt!) > this.nowMs()
    );
  });
  readonly minStart = computed(() => {
    this.nowMs();
    return nextWibMinute();
  });
  readonly unitLabel = computed(() => rentalDurationUnitLabel(this.rental().durationUnit));
  readonly estimate = computed(() => {
    const rental = this.rental();
    const start = parseWibDateTime(this.startAt());
    const end = parseWibDateTime(this.endAt());
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
      return null;
    }
    const units = calculateRentalBillableUnits(start, end, rental.durationUnit);
    if (!units || !rental.unitPriceAmount) return null;
    const total = rental.unitPriceAmount * units * (rental.quantity ?? 1);
    return { units, total, difference: total - rental.priceAmount };
  });

  constructor() {
    const timer = setInterval(() => this.nowMs.set(Date.now()), 30_000);
    effect(() => {
      const rental = this.rental();
      const key = `${rental.id}:${this.viewerId()}`;
      untracked(() => {
        if (key !== this.viewKey) {
          this.viewKey = key;
          this.items.set([]);
          this.loaded.set(false);
          this.formOpen.set(false);
          this.busy.set(null);
          this.clearFeedback();
        }
        // A socket refresh can change the proposal without changing the rental id.
        this.load(rental.id);
      });
    });
    this.destroyRef.onDestroy(() => {
      clearInterval(timer);
      this.loadSubscription?.unsubscribe();
    });
  }

  readonly abs = Math.abs;

  proposedByMe(request: RentalChangeRequest): boolean {
    return request.proposedById === this.viewerId();
  }

  proposerLabel(request: RentalChangeRequest): string {
    if (this.proposedByMe(request)) return 'Anda';
    return request.proposedById === this.rental().buyerId ? 'Buyer' : 'Seller';
  }

  statusLabel(request: RentalChangeRequest): string {
    return {
      PENDING: 'Menunggu jawaban',
      ACCEPTED: 'Diterima',
      REJECTED: 'Ditolak',
      WITHDRAWN: 'Ditarik',
    }[request.status];
  }

  openForm(): void {
    const rental = this.rental();
    this.startAt.set(wibDateTime(rental.bookingStartAt!));
    this.endAt.set(wibDateTime(rental.bookingEndAt!));
    this.note = '';
    this.clearFeedback();
    this.formOpen.set(true);
  }

  propose(): void {
    if (this.busy()) return;
    const start = parseWibDateTime(this.startAt());
    const end = parseWibDateTime(this.endAt());
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
      this.error.set('Lengkapi tanggal dan jam mulai serta selesai.');
      return;
    }
    if (end <= start) {
      this.error.set('Waktu selesai harus setelah waktu mulai.');
      return;
    }
    if (start.getTime() <= Date.now()) {
      this.error.set('Waktu mulai baru harus di masa depan.');
      return;
    }
    this.clearFeedback();
    this.busy.set('propose');
    const key = this.viewKey;
    this.api
      .proposeChange(this.rental().id, {
        startAt: start.toISOString(),
        endAt: end.toISOString(),
        ...(this.note.trim() ? { note: this.note.trim() } : {}),
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (request) => {
          if (key !== this.viewKey) return;
          this.items.update((items) => [
            request,
            ...items.filter((item) => item.id !== request.id),
          ]);
          this.formOpen.set(false);
          this.notice.set(
            `Pengajuan terkirim. Pesanan tetap pada jadwal sekarang sampai ${this.otherParty()} menerima.`,
          );
          this.busy.set(null);
        },
        error: (error) => {
          if (key !== this.viewKey) return;
          this.error.set(error?.error?.message || 'Pengajuan belum terkirim. Silakan coba lagi.');
          this.busy.set(null);
        },
      });
  }

  answer(action: Answer): void {
    const request = this.pending();
    if (!request || this.busy()) return;
    this.clearFeedback();
    this.busy.set(action);
    const key = this.viewKey;
    this.api
      .answerChange(this.rental().id, request.id, action, this.responseNote.trim() || undefined)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          if (key !== this.viewKey) return;
          this.responseNote = '';
          this.notice.set(
            {
              accept: 'Jadwal baru berlaku. Kedua pihak telah diberi tahu.',
              reject: 'Pengajuan ditolak. Pesanan tetap pada jadwal semula.',
              withdraw: 'Pengajuan ditarik. Pesanan tetap pada jadwal semula.',
            }[action],
          );
          this.busy.set(null);
          this.load(this.rental().id, true);
        },
        error: (error) => {
          if (key !== this.viewKey) return;
          this.error.set(error?.error?.message || 'Jawaban belum tersimpan. Silakan coba lagi.');
          this.busy.set(null);
          this.load(this.rental().id);
        },
      });
  }

  retry(): void {
    this.load(this.rental().id);
  }

  private load(id: string, emitRental = false): void {
    this.loadSubscription?.unsubscribe();
    const key = this.viewKey;
    this.loadFailed.set(false);
    this.loadSubscription = this.api.listChanges(id).subscribe({
      next: ({ rental, items }) => {
        if (key !== this.viewKey) return;
        const pendingId = this.pending()?.id;
        if (pendingId && items.some((item) => item.id === pendingId && item.status !== 'PENDING')) {
          if (this.notice()?.startsWith('Pengajuan terkirim.')) this.notice.set(null);
        }
        this.items.set(items);
        this.loaded.set(true);
        if (emitRental) this.rentalChanged.emit(rental);
      },
      error: () => {
        if (key !== this.viewKey) return;
        this.loadFailed.set(true);
        this.loaded.set(true);
      },
    });
  }

  private clearFeedback(): void {
    this.error.set(null);
    this.notice.set(null);
  }
}
