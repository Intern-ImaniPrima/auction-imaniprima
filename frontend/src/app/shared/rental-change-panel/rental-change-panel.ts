import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  untracked,
} from '@angular/core';
import { map } from 'rxjs';
import { RentalChangeRequest, RentalOrder } from '../../core/models';
import { RentalApiService } from '../../core/rental-api.service';
import { calculateRentalBillableUnits, rentalDurationUnitLabel } from '../../core/rental-booking';
import { nextWibMinute, parseWibDateTime, wibDateTime } from '../../core/wib-date-time';
import {
  ScheduleChangeAnswer,
  ScheduleChangeController,
  ScheduleChangeItemView,
  ScheduleChangePanel,
} from '../schedule-change-panel/schedule-change-panel';

function toViewItem(item: RentalChangeRequest): ScheduleChangeItemView {
  return {
    id: item.id,
    proposedById: item.proposedById,
    status: item.status,
    previousStartAt: item.previousStartAt,
    previousEndAt: item.previousEndAt,
    proposedStartAt: item.proposedStartAt,
    proposedEndAt: item.proposedEndAt,
    previousAmount: item.previousPriceAmount,
    proposedAmount: item.proposedPriceAmount,
    difference: item.priceDifference,
    billableUnits: item.billableUnits,
    note: item.note,
    responseNote: item.responseNote,
  };
}

@Component({
  selector: 'app-rental-change-panel',
  imports: [ScheduleChangePanel],
  templateUrl: './rental-change-panel.html',
})
export class RentalChangePanel {
  private readonly api = inject(RentalApiService);
  private readonly controller = new ScheduleChangeController<RentalChangeRequest, RentalOrder>(
    inject(DestroyRef),
  );

  readonly rental = input.required<RentalOrder>();
  readonly viewerId = input.required<string>();
  readonly rentalChanged = output<RentalOrder>();

  readonly items = this.controller.items;
  readonly loaded = this.controller.loaded;
  readonly loadFailed = this.controller.loadFailed;
  readonly formOpen = this.controller.formOpen;
  readonly busy = this.controller.busy;
  readonly error = this.controller.error;
  readonly notice = this.controller.notice;
  readonly startAt = this.controller.startAt;
  readonly endAt = this.controller.endAt;

  readonly pending = this.controller.pending;
  readonly history = this.controller.history;
  readonly pendingView = computed(() => {
    const item = this.pending();
    return item ? toViewItem(item) : null;
  });
  readonly historyViews = computed(() => this.history().map(toViewItem));

  readonly changeable = computed(() => {
    const rental = this.rental();
    if (rental.status !== 'CONFIRMED' || !rental.bookingStartAt || !rental.bookingEndAt) {
      return false;
    }
    return Date.parse(rental.bookingStartAt) > this.controller.nowMs();
  });
  readonly minStart = computed(() => nextWibMinute(this.controller.nowMs()));
  readonly otherParty = computed(() =>
    this.viewerId() === this.rental().buyerId ? 'Seller' : 'Buyer',
  );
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
  readonly quoteSummary = computed(() => {
    const rental = this.rental();
    const quote = this.estimate();
    if (!quote || !rental.unitPriceAmount) return null;
    return {
      units: quote.units,
      unitPriceAmount: rental.unitPriceAmount,
      quantity: rental.quantity ?? 1,
      total: quote.total,
      difference: quote.difference,
    };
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
      const rental = this.rental();
      const key = `${rental.id}:${this.viewerId()}`;
      untracked(() => {
        this.controller.syncEntityKey(key);
        this.load(rental.id);
      });
    });
  }

  openForm(): void {
    const rental = this.rental();
    this.startAt.set(wibDateTime(rental.bookingStartAt!));
    this.endAt.set(wibDateTime(rental.bookingEndAt!));
    this.note = '';
    this.controller.clearFeedback();
    this.formOpen.set(true);
  }

  propose(): void {
    if (this.busy()) return;
    const range = this.controller.validateProposedRange();
    if (!range) return;
    this.controller.submitProposal(
      this.api.proposeChange(this.rental().id, {
        startAt: range.start.toISOString(),
        endAt: range.end.toISOString(),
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
      this.api.answerChange(
        this.rental().id,
        request.id,
        action,
        this.responseNote.trim() || undefined,
      ),
      (emitEntity) => this.load(this.rental().id, emitEntity),
    );
  }

  retry(): void {
    this.load(this.rental().id);
  }

  private load(id: string, emitRental = false): void {
    this.controller.load(
      this.api.listChanges(id).pipe(map(({ rental, items }) => ({ entity: rental, items }))),
      emitRental,
      (rental) => this.rentalChanged.emit(rental),
    );
  }
}
