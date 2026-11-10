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
import { EMPTY, Subscription, expand, reduce } from 'rxjs';

import { TrackingApiService, TrackingTargetType } from '../../core/tracking-api.service';
import { OrderUnitPicker } from '../order-unit-picker/order-unit-picker';

// After readiness: names the vehicles serving this order and, until the schedule starts, lets the
// Seller pick a different set. The parent saves through readiness, which replaces the set for this
// order only; the other orders in each unit's queue stay as they are.
@Component({
  selector: 'app-order-vehicles',
  imports: [OrderUnitPicker],
  template: `
    <section class="order-vehicles" aria-labelledby="order-vehicles-title">
      <div class="vehicles-head">
        <h3 id="order-vehicles-title">Kendaraan pesanan</h3>
        @if (canEdit() && !editing()) {
          <button type="button" class="change" [disabled]="busy()" (click)="startEditing()">
            Ubah kendaraan
          </button>
        }
      </div>
      @if (loading()) {
        <p role="status">Memuat kendaraan...</p>
      } @else if (loadFailed()) {
        <p role="alert">
          Daftar kendaraan belum dapat dimuat.
          <button type="button" class="link" (click)="load()">Coba lagi</button>
        </p>
      } @else {
        <p class="vehicles">{{ labels().length ? labels().join(', ') : 'Belum ada kendaraan' }}</p>
      }
      @if (!canChange()) {
        <small>Kendaraan tidak dapat diganti setelah jadwal layanan dimulai.</small>
      }
      @if (editing() && canEdit()) {
        <app-order-unit-picker
          [targetType]="targetType()"
          [targetId]="targetId()"
          [requiredQuantity]="requiredQuantity()"
          (selectedChange)="draft.set($event)"
        />
        <div class="vehicles-actions">
          <button type="button" class="cancel" [disabled]="busy()" (click)="editing.set(false)">
            Batal
          </button>
          <button
            type="button"
            class="save"
            [disabled]="busy() || !draft() || unchanged()"
            (click)="submit()"
          >
            {{ busy() ? 'Menyimpan...' : 'Simpan kendaraan' }}
          </button>
        </div>
      }
    </section>
  `,
  styles: [
    `
      :host {
        display: block;
        min-width: 0;
      }
      .order-vehicles {
        display: grid;
        gap: var(--space-2);
        border-top: 1px solid var(--color-border);
        padding-top: var(--space-3);
        margin-top: var(--space-3);
      }
      .vehicles-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-3);
      }
      h3 {
        margin: 0;
        font-size: var(--text-md);
      }
      p {
        margin: 0;
        overflow-wrap: anywhere;
      }
      .vehicles {
        font-weight: var(--weight-semibold);
      }
      small {
        color: var(--color-text-secondary);
        font-size: var(--text-sm);
      }
      button {
        min-height: 40px;
        border-radius: var(--radius-md);
        padding: 0 var(--space-4);
        font: inherit;
        font-size: var(--text-sm);
        font-weight: var(--weight-semibold);
        cursor: pointer;
      }
      button:focus-visible {
        outline: var(--focus-outline);
        outline-offset: 2px;
      }
      button:disabled {
        cursor: not-allowed;
        opacity: var(--opacity-disabled, 0.55);
      }
      .change,
      .cancel {
        border: 1px solid var(--color-border-strong);
        background: var(--color-surface);
        color: var(--color-text);
      }
      .save {
        border: 1px solid var(--color-brand);
        background: var(--color-brand);
        color: var(--color-text-inverse);
      }
      .link {
        min-height: 0;
        border: 0;
        padding: 0;
        background: none;
        color: var(--color-brand-text);
        text-decoration: underline;
      }
      .vehicles-actions {
        display: flex;
        justify-content: flex-end;
        gap: var(--space-2);
      }
    `,
  ],
})
export class OrderVehicles {
  readonly targetType = input.required<TrackingTargetType>();
  readonly targetId = input.required<string>();
  readonly requiredQuantity = input.required<number>();
  // False once the order's schedule has started: the server refuses a replacement then.
  readonly canChange = input(false);
  readonly busy = input(false);
  // Bumped by the parent after a save, to reread the vehicles and close the picker.
  readonly version = input(0);
  readonly save = output<string[]>();

  readonly labels = signal<string[]>([]);
  readonly loading = signal(false);
  readonly loadFailed = signal(false);
  readonly editing = signal(false);
  readonly draft = signal<string[] | null>(null);
  private readonly serverCanChange = signal(false);
  readonly canEdit = computed(
    () => this.canChange() && this.serverCanChange() && !this.loading() && !this.loadFailed(),
  );
  private readonly currentIds = signal<string[]>([]);
  readonly unchanged = computed(() => {
    const draft = this.draft();
    const current = this.currentIds();
    return !!draft && draft.length === current.length && draft.every((id) => current.includes(id));
  });
  private readonly api = inject(TrackingApiService);
  private readonly destroyRef = inject(DestroyRef);
  private loadSubscription: Subscription | null = null;

  constructor() {
    effect(() => {
      this.targetType();
      this.targetId();
      this.version();
      untracked(() => {
        this.editing.set(false);
        this.load();
      });
    });
    effect(() => {
      if (!this.canEdit()) {
        this.editing.set(false);
        this.draft.set(null);
      }
    });
  }

  startEditing(): void {
    if (!this.canEdit() || this.busy()) return;
    this.draft.set(null);
    this.editing.set(true);
  }

  submit(): void {
    const draft = this.draft();
    if (this.canEdit() && !this.busy() && draft && !this.unchanged()) this.save.emit(draft);
  }

  load(): void {
    this.loadSubscription?.unsubscribe();
    const type = this.targetType(),
      id = this.targetId();
    this.loading.set(true);
    this.loadFailed.set(false);
    this.loadSubscription = this.api
      .assigned(type, id, 1)
      .pipe(
        expand(
          (page) =>
            page.meta.page < page.meta.totalPages
              ? this.api.assigned(type, id, page.meta.page + 1)
              : EMPTY,
          1,
        ),
        reduce(
          (all, page) => ({
            canChange: all.canChange && page.canChange,
            items: [...all.items, ...page.items],
          }),
          { canChange: true, items: [] as { id: string; label: string }[] },
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (page) => {
          this.labels.set(page.items.map((unit) => unit.label));
          this.currentIds.set(page.items.map((unit) => unit.id));
          this.serverCanChange.set(page.canChange);
          this.loading.set(false);
        },
        error: () => {
          this.loading.set(false);
          this.loadFailed.set(true);
        },
      });
  }
}
