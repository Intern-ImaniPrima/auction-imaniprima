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

import { Order, OrderChangeRequest } from '../../core/models';
import { OperationsApiService } from '../../core/operations-api.service';
import { nextWibMinute, parseWibDateTime, wibDateTime } from '../../core/wib-date-time';
import { DateTimeField } from '../date-time-field/date-time-field';
import { MoneyPipe } from '../money.pipe';

type Answer = 'accept' | 'reject' | 'withdraw';

// A paid Reverse order is one agreed package, so a new schedule comes with the package price both
// parties agree on (unchanged by default). Until the other party accepts, the order stays as is.
@Component({
  selector: 'app-order-change-panel',
  imports: [DatePipe, FormsModule, DateTimeField, MoneyPipe, AppIcon, ButtonDirective],
  templateUrl: './order-change-panel.html',
  styleUrl: '../rental-change-panel/rental-change-panel.scss',
})
export class OrderChangePanel {
  readonly order = input.required<Order>();
  readonly viewerId = input.required<string>();
  readonly orderChanged = output<Order>();

  private readonly api = inject(OperationsApiService);
  private readonly destroyRef = inject(DestroyRef);
  private loadSubscription: Subscription | null = null;
  private viewKey = '';

  readonly items = signal<OrderChangeRequest[]>([]);
  readonly loadFailed = signal(false);
  readonly busy = signal<Answer | 'propose' | null>(null);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly formOpen = signal(false);
  readonly startAt = signal('');
  readonly endAt = signal('');
  readonly amount = signal<number | null>(null);
  private readonly nowMs = signal(Date.now());
  note = '';
  responseNote = '';

  readonly pending = computed(() => this.items().find((item) => item.status === 'PENDING') ?? null);
  readonly history = computed(() => this.items().filter((item) => item.status !== 'PENDING'));
  readonly isBuyer = computed(() => this.order().buyerId === this.viewerId());
  readonly otherParty = computed(() => (this.isBuyer() ? 'Seller' : 'Buyer'));
  // Open for a paid single-Seller Reverse order that has not started.
  readonly changeable = computed(() => {
    const order = this.order();
    return (
      order.orderType === 'REVERSE_AUCTION' &&
      !order.orderGroupId &&
      order.status === 'CONFIRMED' &&
      Boolean(order.bookingStartAt) &&
      Date.parse(order.bookingStartAt!) > this.nowMs()
    );
  });
  readonly minStart = computed(() => {
    this.nowMs();
    return nextWibMinute();
  });
  readonly difference = computed(() => (this.amount() ?? 0) - this.order().amount);
  readonly abs = Math.abs;

  constructor() {
    const timer = setInterval(() => this.nowMs.set(Date.now()), 30_000);
    effect(() => {
      const order = this.order();
      const key = `${order.id}:${this.viewerId()}`;
      untracked(() => {
        if (key !== this.viewKey) {
          this.viewKey = key;
          this.items.set([]);
          this.formOpen.set(false);
          this.busy.set(null);
          this.clearFeedback();
        }
        this.load(order.id);
      });
    });
    this.destroyRef.onDestroy(() => {
      clearInterval(timer);
      this.loadSubscription?.unsubscribe();
    });
  }

  proposedByMe(request: OrderChangeRequest): boolean {
    return request.proposedById === this.viewerId();
  }

  proposerLabel(request: OrderChangeRequest): string {
    if (this.proposedByMe(request)) return 'Anda';
    return request.proposedById === this.order().buyerId ? 'Buyer' : 'Seller';
  }

  statusLabel(request: OrderChangeRequest): string {
    return {
      PENDING: 'Menunggu jawaban',
      ACCEPTED: 'Diterima',
      REJECTED: 'Ditolak',
      WITHDRAWN: 'Ditarik',
    }[request.status];
  }

  openForm(): void {
    const order = this.order();
    this.startAt.set(wibDateTime(order.bookingStartAt!));
    this.endAt.set(wibDateTime(order.bookingEndAt!));
    this.amount.set(order.amount);
    this.note = '';
    this.clearFeedback();
    this.formOpen.set(true);
  }

  propose(): void {
    if (this.busy()) return;
    const start = parseWibDateTime(this.startAt());
    const end = parseWibDateTime(this.endAt());
    const amount = Number(this.amount());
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
    if (!Number.isFinite(amount) || amount <= 0) {
      this.error.set('Isi harga paket untuk jadwal baru.');
      return;
    }
    this.clearFeedback();
    this.busy.set('propose');
    const key = this.viewKey;
    this.api
      .proposeOrderChange(this.order().id, {
        startAt: start.toISOString(),
        endAt: end.toISOString(),
        ...(amount !== this.order().amount ? { amount } : {}),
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
      .answerOrderChange(this.order().id, request.id, action, this.responseNote.trim() || undefined)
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
          this.load(this.order().id, true);
        },
        error: (error) => {
          if (key !== this.viewKey) return;
          this.error.set(error?.error?.message || 'Jawaban belum tersimpan. Silakan coba lagi.');
          this.busy.set(null);
          this.load(this.order().id);
        },
      });
  }

  retry(): void {
    this.load(this.order().id);
  }

  private load(id: string, emitOrder = false): void {
    this.loadSubscription?.unsubscribe();
    const key = this.viewKey;
    this.loadFailed.set(false);
    this.loadSubscription = this.api.listOrderChanges(id).subscribe({
      next: ({ order, items }) => {
        if (key !== this.viewKey) return;
        const pendingId = this.pending()?.id;
        if (pendingId && items.some((item) => item.id === pendingId && item.status !== 'PENDING')) {
          if (this.notice()?.startsWith('Pengajuan terkirim.')) this.notice.set(null);
        }
        this.items.set(items);
        if (emitOrder) this.orderChanged.emit(order);
      },
      error: () => {
        if (key !== this.viewKey) return;
        this.loadFailed.set(true);
      },
    });
  }

  private clearFeedback(): void {
    this.error.set(null);
    this.notice.set(null);
  }
}
