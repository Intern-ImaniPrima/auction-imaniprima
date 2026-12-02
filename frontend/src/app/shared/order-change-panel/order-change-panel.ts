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
import { map } from 'rxjs';
import { Order, OrderChangeRequest } from '../../core/models';
import { OperationsApiService } from '../../core/operations-api.service';
import { nextWibMinute, wibDateTime } from '../../core/wib-date-time';
import {
  ScheduleChangeAnswer,
  ScheduleChangeController,
  ScheduleChangeItemView,
  ScheduleChangePanel,
} from '../schedule-change-panel/schedule-change-panel';

function toViewItem(item: OrderChangeRequest): ScheduleChangeItemView {
  return {
    id: item.id,
    proposedById: item.proposedById,
    status: item.status,
    previousStartAt: item.previousStartAt,
    previousEndAt: item.previousEndAt,
    proposedStartAt: item.proposedStartAt,
    proposedEndAt: item.proposedEndAt,
    previousAmount: item.previousAmount,
    proposedAmount: item.proposedAmount,
    difference: item.amountDifference,
    note: item.note,
    responseNote: item.responseNote,
  };
}

// A paid Reverse order is one agreed package, so a new schedule comes with the package price both
// parties agree on (unchanged by default). Until the other party accepts, the order stays as is.
@Component({
  selector: 'app-order-change-panel',
  imports: [ScheduleChangePanel],
  templateUrl: './order-change-panel.html',
})
export class OrderChangePanel {
  private readonly api = inject(OperationsApiService);
  private readonly controller = new ScheduleChangeController<OrderChangeRequest, Order>(
    inject(DestroyRef),
  );

  readonly order = input.required<Order>();
  readonly viewerId = input.required<string>();
  readonly orderChanged = output<Order>();

  readonly items = this.controller.items;
  readonly loadFailed = this.controller.loadFailed;
  readonly formOpen = this.controller.formOpen;
  readonly busy = this.controller.busy;
  readonly error = this.controller.error;
  readonly notice = this.controller.notice;
  readonly startAt = this.controller.startAt;
  readonly endAt = this.controller.endAt;
  readonly amount = signal<number | null>(null);

  readonly pending = this.controller.pending;
  readonly history = this.controller.history;
  readonly pendingView = computed(() => {
    const item = this.pending();
    return item ? toViewItem(item) : null;
  });
  readonly historyViews = computed(() => this.history().map(toViewItem));

  readonly changeable = computed(() => {
    const order = this.order();
    if (
      order.orderType !== 'REVERSE_AUCTION' ||
      order.orderGroupId ||
      !order.availabilityId ||
      order.availability?.quantityPeriods ||
      order.status !== 'CONFIRMED' ||
      !order.bookingStartAt ||
      !order.bookingEndAt
    ) {
      return false;
    }
    return Date.parse(order.bookingStartAt) > this.controller.nowMs();
  });
  readonly minStart = computed(() => nextWibMinute(this.controller.nowMs()));
  readonly otherParty = computed(() =>
    this.viewerId() === this.order().buyerId ? 'Seller' : 'Buyer',
  );
  readonly difference = computed(() => {
    const entered = Number(this.amount());
    if (!Number.isFinite(entered) || entered <= 0) return 0;
    return entered - this.order().amount;
  });

  get note(): string {
    return this.controller.note;
  }
  set note(value: string) {
    this.controller.note = value;
  }
  get responseNote(): string {
    return this.controller.responseNote;
  }
  set responseNote(value: string) {
    this.controller.responseNote = value;
  }

  constructor() {
    effect(() => {
      const order = this.order();
      const key = `${order.id}:${this.viewerId()}`;
      untracked(() => {
        this.controller.syncEntityKey(key);
        this.load(order.id);
      });
    });
  }

  openForm(): void {
    const order = this.order();
    this.startAt.set(wibDateTime(order.bookingStartAt!));
    this.endAt.set(wibDateTime(order.bookingEndAt!));
    this.amount.set(order.amount);
    this.note = '';
    this.controller.clearFeedback();
    this.formOpen.set(true);
  }

  propose(): void {
    if (this.busy()) return;
    const range = this.controller.validateProposedRange();
    if (!range) return;
    const amount = Number(this.amount());
    if (!Number.isFinite(amount) || amount <= 0) {
      this.error.set('Isi harga paket untuk jadwal baru.');
      return;
    }
    this.controller.submitProposal(
      this.api.proposeOrderChange(this.order().id, {
        startAt: range.start.toISOString(),
        endAt: range.end.toISOString(),
        ...(amount !== this.order().amount ? { amount } : {}),
        ...(this.note.trim() ? { note: this.note.trim() } : {}),
      }),
      this.otherParty(),
    );
  }

  answer(action: ScheduleChangeAnswer): void {
    const request = this.pending();
    if (!request || this.busy()) return;
    this.controller.submitAnswer(
      action,
      this.api.answerOrderChange(
        this.order().id,
        request.id,
        action,
        this.responseNote.trim() || undefined,
      ),
      (emitEntity) => this.load(this.order().id, emitEntity),
    );
  }

  retry(): void {
    this.load(this.order().id);
  }

  private load(id: string, emitOrder = false): void {
    this.controller.load(
      this.api.listOrderChanges(id).pipe(map(({ order, items }) => ({ entity: order, items }))),
      emitOrder,
      (order) => this.orderChanged.emit(order),
    );
  }
}
