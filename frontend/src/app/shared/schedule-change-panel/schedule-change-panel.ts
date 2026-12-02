import { DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, input, model, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Observable, Subscription } from 'rxjs';
import { RentalChangeStatus } from '../../core/models';
import { parseWibDateTime } from '../../core/wib-date-time';
import { ButtonDirective } from '../button/button.directive';
import { DateTimeField } from '../date-time-field/date-time-field';
import { AppIcon } from '../icon/icon';
import { MoneyPipe } from '../money.pipe';

export type ScheduleChangeAnswer = 'accept' | 'reject' | 'withdraw';
export type ScheduleChangeBusy = ScheduleChangeAnswer | 'propose' | null;

export interface ScheduleChangeItemView {
  id: string;
  proposedById: string;
  status: RentalChangeStatus;
  previousStartAt: string;
  previousEndAt: string;
  proposedStartAt: string;
  proposedEndAt: string;
  previousAmount: number;
  proposedAmount: number;
  difference: number;
  billableUnits?: number | null;
  note?: string | null;
  responseNote?: string | null;
}

const CHANGE_STATUS_LABELS: Record<RentalChangeStatus, string> = {
  PENDING: 'Menunggu jawaban',
  ACCEPTED: 'Diterima',
  REJECTED: 'Ditolak',
  WITHDRAWN: 'Ditarik',
};

/**
 * Shared state, timer, stale-response guard and submission lifecycle used by both rental and
 * reverse-order schedule change panels.
 */
export class ScheduleChangeController<
  TItem extends { id: string; status: RentalChangeStatus; proposedById: string },
  TEntity,
> {
  readonly items = signal<TItem[]>([]);
  readonly loaded = signal(false);
  readonly loadFailed = signal(false);
  readonly formOpen = signal(false);
  readonly busy = signal<ScheduleChangeBusy>(null);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly startAt = signal('');
  readonly endAt = signal('');
  readonly nowMs = signal(Date.now());
  note = '';
  responseNote = '';

  viewKey = '';
  private loadSubscription: Subscription | null = null;
  private timerId: ReturnType<typeof setInterval> | null = null;

  readonly pending = computed(() => this.items().find((item) => item.status === 'PENDING') || null);
  readonly history = computed(() => this.items().filter((item) => item.status !== 'PENDING'));

  constructor(private readonly destroyRef: DestroyRef) {
    this.timerId = setInterval(() => this.nowMs.set(Date.now()), 30_000);
    this.destroyRef.onDestroy(() => {
      if (this.timerId) {
        clearInterval(this.timerId);
        this.timerId = null;
      }
      this.loadSubscription?.unsubscribe();
    });
  }

  syncEntityKey(nextKey: string): void {
    if (nextKey === this.viewKey) return;
    this.viewKey = nextKey;
    this.items.set([]);
    this.loaded.set(false);
    this.formOpen.set(false);
    this.busy.set(null);
    this.clearFeedback();
  }

  clearFeedback(): void {
    this.error.set(null);
    this.notice.set(null);
  }

  proposedByMe(item: { proposedById: string }, viewerId: string): boolean {
    return item.proposedById === viewerId;
  }

  proposerLabel(item: { proposedById: string }, viewerId: string, buyerId: string): string {
    if (this.proposedByMe(item, viewerId)) return 'Anda';
    return item.proposedById === buyerId ? 'Buyer' : 'Seller';
  }

  statusLabel(item: { status: RentalChangeStatus }): string {
    return CHANGE_STATUS_LABELS[item.status];
  }

  validateProposedRange(): { start: Date; end: Date } | null {
    const start = parseWibDateTime(this.startAt());
    const end = parseWibDateTime(this.endAt());
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
      this.error.set('Lengkapi tanggal dan jam mulai serta selesai.');
      return null;
    }
    if (end <= start) {
      this.error.set('Waktu selesai harus setelah waktu mulai.');
      return null;
    }
    if (start.getTime() <= Date.now()) {
      this.error.set('Waktu mulai baru harus di masa depan.');
      return null;
    }
    return { start, end };
  }

  load(
    fetch$: Observable<{ entity: TEntity; items: TItem[] }>,
    emitEntity: boolean,
    onEntityUpdated: (entity: TEntity) => void,
  ): void {
    this.loadSubscription?.unsubscribe();
    const key = this.viewKey;
    this.loadFailed.set(false);
    this.loadSubscription = fetch$.subscribe({
      next: ({ entity, items }) => {
        if (key !== this.viewKey) return;
        const pendingId = this.pending()?.id;
        if (pendingId && items.some((item) => item.id === pendingId && item.status !== 'PENDING')) {
          if (this.notice()?.startsWith('Pengajuan terkirim.')) this.notice.set(null);
        }
        this.items.set(items);
        this.loaded.set(true);
        if (emitEntity) onEntityUpdated(entity);
      },
      error: () => {
        if (key !== this.viewKey) return;
        this.loadFailed.set(true);
        this.loaded.set(true);
      },
    });
  }

  submitProposal(request$: Observable<TItem>, otherParty: string): void {
    this.clearFeedback();
    this.busy.set('propose');
    const key = this.viewKey;
    request$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (request) => {
        if (key !== this.viewKey) return;
        this.items.update((items) => [request, ...items.filter((item) => item.id !== request.id)]);
        this.formOpen.set(false);
        this.notice.set(
          `Pengajuan terkirim. Pesanan tetap pada jadwal sekarang sampai ${otherParty} menerima.`,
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

  submitAnswer(
    action: ScheduleChangeAnswer,
    request$: Observable<unknown>,
    reload: (emitEntity: boolean) => void,
  ): void {
    this.clearFeedback();
    this.busy.set(action);
    const key = this.viewKey;
    request$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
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
        reload(true);
      },
      error: (error) => {
        if (key !== this.viewKey) return;
        this.error.set(error?.error?.message || 'Jawaban belum tersimpan. Silakan coba lagi.');
        this.busy.set(null);
        reload(false);
      },
    });
  }
}

@Component({
  selector: 'app-schedule-change-panel',
  imports: [ButtonDirective, DatePipe, DateTimeField, FormsModule, MoneyPipe, AppIcon],
  templateUrl: './schedule-change-panel.html',
  styleUrl: './schedule-change-panel.scss',
})
export class ScheduleChangePanel {
  readonly headingId = input('schedule-change-title');
  readonly currency = input('IDR');
  readonly buyerId = input.required<string>();
  readonly viewerId = input.required<string>();
  readonly otherParty = input.required<string>();
  readonly changeable = input(false);
  readonly minStart = input('');
  readonly pending = input<ScheduleChangeItemView | null>(null);
  readonly history = input<ScheduleChangeItemView[]>([]);
  readonly busy = input<ScheduleChangeBusy>(null);
  readonly notice = input<string | null>(null);
  readonly error = input<string | null>(null);
  readonly loadFailed = input(false);
  readonly unitLabel = input('');
  readonly zeroDiffPendingText = input('Total sewa tidak berubah.');
  readonly allowAmountInput = input(false);
  readonly rentalQuoteSummary = input<{
    units: number;
    unitPriceAmount: number;
    quantity: number;
    total: number;
    difference: number;
  } | null>(null);
  readonly packageDifference = input(0);

  readonly formOpen = model(false);
  readonly startAt = model('');
  readonly endAt = model('');
  readonly amount = model<number | null>(null);
  readonly note = model('');
  readonly responseNote = model('');

  readonly openFormRequested = output<void>();
  readonly proposeRequested = output<void>();
  readonly answerRequested = output<ScheduleChangeAnswer>();
  readonly retryRequested = output<void>();

  readonly abs = Math.abs;

  proposedByMe(item: { proposedById: string }): boolean {
    return item.proposedById === this.viewerId();
  }

  proposerLabel(item: { proposedById: string }): string {
    if (this.proposedByMe(item)) return 'Anda';
    return item.proposedById === this.buyerId() ? 'Buyer' : 'Seller';
  }

  statusLabel(item: { status: RentalChangeStatus }): string {
    return CHANGE_STATUS_LABELS[item.status];
  }
}
